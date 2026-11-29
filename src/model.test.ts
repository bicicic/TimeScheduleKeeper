import { describe, expect, it } from "vitest";
import {
  advance,
  changeSessionTime,
  checkpoint,
  clearResults,
  compactSchedule,
  format,
  insertSessionBefore,
  metrics,
  restoreCheckpoint,
  returnToPreviousSession,
  startSession,
  timestamp,
  togglePause,
  untilStart,
  validate,
  type State,
} from "./model";
const date = "2026-11-28";
const at = (time: string) => timestamp(date, time);
const state = (): State => ({
  version: 1,
  name: "テスト",
  date,
  status: "idle",
  records: [],
  sessions: [
    { id: "a", title: "講演", start: "10:00", end: "10:30" },
    { id: "b", title: "質疑", start: "10:30", end: "10:50" },
  ],
});
describe("時間計算", () => {
  it("予定の持ち時間を維持し、遅れと前倒しを符号付きで計算する", () => {
    const s = state().sessions[0];
    expect(
      metrics(s, { id: "a", started: at("10:05") }, date, at("10:15")),
    ).toMatchObject({
      elapsed: 600000,
      remaining: 1200000,
      delay: 300000,
      over: false,
    });
    expect(
      metrics(s, { id: "a", started: at("09:57") }, date, at("10:07")).delay,
    ).toBe(-180000);
  });
  it("残り1秒から超過0秒、超過1秒に切り替わる", () => {
    const s = state().sessions[0],
      r = { id: "a", started: at("10:00") };
    expect(metrics(s, r, date, at("10:30") - 1000)).toMatchObject({
      remaining: 1000,
      over: false,
    });
    expect(metrics(s, r, date, at("10:30"))).toMatchObject({
      remaining: 0,
      overtime: 0,
      over: true,
      progress: 100,
    });
    expect(metrics(s, r, date, at("10:30") + 1000)).toMatchObject({
      overtime: 1000,
      delay: 1000,
      progress: 100,
    });
  });
  it("持ち時間変更で超過から残り時間に戻り、開始実績を保つ", () => {
    const s = state().sessions[0],
      r = { id: "a", started: at("10:00") };
    expect(metrics({ ...s, end: "10:10" }, r, date, at("10:15")).overtime).toBe(
      300000,
    );
    expect(metrics({ ...s, end: "10:20" }, r, date, at("10:15"))).toMatchObject(
      { remaining: 300000, over: false, progress: 75 },
    );
  });
  it("終了後の値は固定し、早期終了の進捗と前倒しを保持する", () => {
    expect(
      metrics(
        state().sessions[0],
        { id: "a", started: at("10:00"), ended: at("10:15") },
        date,
        at("11:00"),
      ),
    ).toMatchObject({
      elapsed: 900000,
      remaining: 900000,
      progress: 50,
      delay: -900000,
    });
  });
  it("時間表示は秒を切り捨て、1時間以上は時を含む", () => {
    expect(format(59999)).toBe("00:59");
    expect(format(-3601000)).toBe("01:00:01");
  });
});
describe("予定と進行", () => {
  it("時刻の連続性を要求し、不正な予定を拒否する", () => {
    expect(validate(state())).toEqual([]);
    const gap = state();
    gap.sessions[1].start = "10:40";
    expect(validate(gap).length).toBeGreaterThan(0);
    const s = state();
    s.sessions[1].start = "10:20";
    expect(validate(s).length).toBeGreaterThan(0);
    s.sessions[1] = {
      ...s.sessions[1],
      title: "",
      start: "12:00",
      end: "11:00",
    };
    expect(validate(s).length).toBeGreaterThan(1);
  });
  it("切り替えで実績を確定し、次行のタイマーをリセットする", () => {
    const s = startSession(state(), "a", at("10:00"));
    const next = advance(s, at("10:32"));
    expect(next.records).toEqual([
      { id: "a", started: at("10:00"), ended: at("10:32") },
      { id: "b", started: at("10:32") },
    ]);
    expect(
      metrics(next.sessions[1], next.records[1], date, at("10:32")),
    ).toMatchObject({ elapsed: 0, progress: 0, delay: 120000 });
    expect(advance(next, at("10:32"))).toBe(next);
    expect(advance(next, at("10:55")).status).toBe("ended");
  });
  it("途中行からの開始を拒否し、終了後の重複操作を無視する", () => {
    const idle = state();
    expect(startSession(idle, "b", at("10:40"))).toBe(idle);
    const s = startSession(idle, "a", at("10:00"));
    expect(s.records[0].id).toBe("a");
    const ended = advance(s, at("10:50"), true);
    expect(ended.status).toBe("ended");
    expect(advance(ended, at("10:51"))).toBe(ended);
  });
});

describe("前のセッションに戻る", () => {
  it("切り替えを取り消し、元の経過時間・開始時刻・中断累計を保持する", () => {
    const s = startSession(state(), "a", at("10:00"));
    const resumed = togglePause(togglePause(s, at("10:02")), at("10:04"));
    const next = advance(resumed, at("10:10"));
    const back = returnToPreviousSession(next, at("10:12"));
    expect(back.status).toBe("running");
    expect(back.sessions).toEqual(s.sessions);
    expect(back.records).toEqual([
      {
        id: "a",
        started: at("10:00"),
        ended: undefined,
        pausedAt: undefined,
        pausedMs: 240000,
      },
    ]);
    expect(
      metrics(back.sessions[0], back.records[0], date, at("10:12")),
    ).toMatchObject({ elapsed: 480000, remaining: 1320000, startDelay: 0 });
    expect(
      metrics(back.sessions[0], back.records[0], date, at("10:13")).elapsed,
    ).toBe(540000);
    expect(next.records).toHaveLength(2);
    expect(next.records[0].ended).toBe(at("10:10"));
    // 戻る前の開始時刻を再利用せず、次へ進んだ時点で記録し直す。
    const forward = advance(back, at("10:15"));
    expect(forward.records[1]).toEqual({ id: "b", started: at("10:15") });
    expect(
      metrics(forward.sessions[0], forward.records[0], date, at("11:00"))
        .elapsed,
    ).toBe(660000);
  });
  it("中断中に戻った場合は前のセッションも中断状態で復元する", () => {
    const next = advance(startSession(state(), "a", at("10:00")), at("10:10"));
    const paused = togglePause(next, at("10:11"));
    const back = returnToPreviousSession(paused, at("10:20"));
    expect(back.records[0].pausedAt).toBe(at("10:20"));
    expect(
      metrics(back.sessions[0], back.records[0], date, at("10:30")).elapsed,
    ).toBe(600000);
    expect(advance(back, at("10:30"))).toBe(back);
    const resumed = togglePause(back, at("10:30"));
    expect(
      metrics(resumed.sessions[0], resumed.records[0], date, at("10:31"))
        .elapsed,
    ).toBe(660000);
  });
  it("繰り返し戻っても過去の実績と経過時間が重複しない", () => {
    const s = state();
    s.sessions.push({ id: "c", title: "閉会", start: "10:50", end: "11:10" });
    const second = advance(startSession(s, "a", at("10:00")), at("10:10"));
    const third = advance(second, at("10:15"));
    const back = returnToPreviousSession(third, at("10:20"));
    expect(back.records[0]).toEqual(third.records[0]);
    expect(
      metrics(back.sessions[1], back.records[1], date, at("10:21")).elapsed,
    ).toBe(360000);
    const first = returnToPreviousSession(back, at("10:21"));
    expect(first.records).toHaveLength(1);
    expect(
      metrics(first.sessions[0], first.records[0], date, at("10:21")).elapsed,
    ).toBe(600000);
    expect(returnToPreviousSession(first, at("10:22"))).toBe(first);
  });
  it("全完了後は最後のセッションのみ再開し、1件の予定でも戻れる", () => {
    const s = state();
    s.sessions = s.sessions.slice(0, 1);
    const ended = advance(startSession(s, "a", at("10:00")), at("10:35"));
    const back = returnToPreviousSession(ended, at("10:40"));
    expect(back.status).toBe("running");
    expect(
      metrics(back.sessions[0], back.records[0], date, at("10:40")),
    ).toMatchObject({ elapsed: 2100000, overtime: 300000 });
    expect(advance(back, at("10:41")).status).toBe("ended");
    const all = advance(
      advance(startSession(state(), "a", at("10:00")), at("10:30")),
      at("10:50"),
    );
    const last = returnToPreviousSession(all, at("11:00"));
    expect(last.records[0]).toEqual(all.records[0]);
    expect(last.records[1].id).toBe("b");
    expect(last.records[1].ended).toBeUndefined();
  });
  it("戻った後も保存・復元でき、ページを閉じていた時間は加算しない", () => {
    const next = advance(startSession(state(), "a", at("10:00")), at("10:10"));
    const back = returnToPreviousSession(
      checkpoint(next, at("10:11")),
      at("10:15"),
    );
    expect(back.checkpointAt).toBeUndefined();
    const saved = JSON.parse(JSON.stringify(checkpoint(back, at("10:16"))));
    const restored = restoreCheckpoint(saved, at("11:00"));
    expect(restored.records).toHaveLength(1);
    expect(
      metrics(restored.sessions[0], restored.records[0], date, at("11:00"))
        .elapsed,
    ).toBe(660000);
    expect(validate(restored)).toEqual([]);
  });
  it("開始前・先頭の進行中・実績のない状態では変更しない", () => {
    const idle = state();
    expect(returnToPreviousSession(idle, at("10:00"))).toBe(idle);
    const first = startSession(idle, "a", at("10:00"));
    expect(returnToPreviousSession(first, at("10:01"))).toBe(first);
    const empty = { ...idle, status: "ended" as const };
    expect(returnToPreviousSession(empty, at("11:00"))).toBe(empty);
  });
});

it("開始時の当日を基準日にし、進行中は保持する", () => {
  const s = state();
  s.date = "2026-11-01";
  const started = startSession(s, "a", at("10:00"));
  expect(started.date).toBe(date);
  expect(advance(started, at("10:10")).date).toBe(date);
});

it("開始前の待ち時間と予定開始後の経過を当日基準で計算する", () => {
  const session = state().sessions[0];
  expect(untilStart(session, at("09:55"))).toBe(300000);
  expect(untilStart(session, at("10:00"))).toBe(0);
  expect(untilStart(session, at("10:05"))).toBe(-300000);
});

describe("順序変更・削除に伴う予定の詰め直し", () => {
  it("並べ替えても各持ち時間と元の先頭開始時刻を保ち、空きを詰める", () => {
    const s = state();
    const packed = compactSchedule(s, [s.sessions[1], s.sessions[0]]);
    expect(packed.sessions.map((x) => [x.id, x.start, x.end])).toEqual([
      ["b", "10:00", "10:20"],
      ["a", "10:20", "10:50"],
    ]);
    expect(s.sessions[1].start).toBe("10:30");
  });
  it("先頭削除後も元の開始時刻を保ち、全行削除も許可する", () => {
    const s = state();
    expect(compactSchedule(s, [s.sessions[1]]).sessions[0]).toMatchObject({
      start: "10:00",
      end: "10:20",
    });
    expect(compactSchedule(s, []).sessions).toEqual([]);
  });
  it("進行中は現在行を変更せず、その予定終了から未開始行を詰める", () => {
    const s = startSession(state(), "a", at("10:05"));
    const packed = compactSchedule(s, s.sessions);
    expect(packed.sessions[0]).toEqual(s.sessions[0]);
    expect(packed.sessions[1]).toMatchObject({ start: "10:30", end: "10:50" });
    expect(packed.records).toEqual(s.records);
    expect(() => compactSchedule(s, [s.sessions[1]])).toThrow();
  });
  it("不正な持ち時間と日付またぎを拒否する", () => {
    const s = state();
    expect(() =>
      compactSchedule(s, [{ ...s.sessions[0], end: "09:00" }]),
    ).toThrow();
    s.sessions[0].start = "23:30";
    expect(() =>
      compactSchedule(s, [{ ...s.sessions[1], start: "10:00", end: "11:00" }]),
    ).toThrow();
  });
});

describe("時刻編集の連動", () => {
  it("終了変更は当該の持ち時間を変更し、後続の持ち時間を保って詰める", () => {
    const s = state();
    expect(
      changeSessionTime(s, "a", "end", "10:15").sessions.map((x) => [
        x.start,
        x.end,
      ]),
    ).toEqual([
      ["10:00", "10:15"],
      ["10:15", "10:35"],
    ]);
    expect(changeSessionTime(s, "a", "end", "10:50").sessions[1]).toMatchObject(
      { start: "10:50", end: "11:10" },
    );
    expect(s.sessions[0].end).toBe("10:30");
  });
  it("開始変更では終了と後続を維持し、前の未開始行を逆算する", () => {
    const original = state();
    const s = changeSessionTime(original, "a", "start", "09:50");
    expect(s.sessions[0]).toMatchObject({ start: "09:50", end: "10:30" });
    expect(s.sessions[1]).toEqual(original.sessions[1]);
    const last = changeSessionTime(original, "b", "start", "10:45");
    expect(last.sessions[0]).toMatchObject({ start: "10:15", end: "10:45" });
    expect(last.sessions[1]).toMatchObject({ start: "10:45", end: "10:50" });
  });
  it("進行中と完了行の予定時刻を変更しても実績を維持する", () => {
    const s = startSession(state(), "a", at("10:05"));
    expect(changeSessionTime(s, "a", "end", "10:20").records).toEqual(
      s.records,
    );
    const next = advance(s, at("10:30"));
    expect(changeSessionTime(next, "a", "end", "10:20").records).toEqual(
      next.records,
    );
  });
  it("不正時刻、ゼロ以下の持ち時間、日付またぎを拒否する", () => {
    expect(() => changeSessionTime(state(), "a", "end", "")).toThrow();
    expect(() => changeSessionTime(state(), "a", "end", "10:00")).toThrow();
    expect(() => changeSessionTime(state(), "a", "start", "23:40")).toThrow();
    expect(() => changeSessionTime(state(), "a", "end", "23:50")).toThrow();
  });
});

it("開始変更で前の複数行の持ち時間を維持し、後続は固定する", () => {
  const s = state();
  s.sessions.push(
    { id: "c", title: "閉会", start: "11:10", end: "11:30" },
    { id: "d", title: "撤収", start: "11:30", end: "12:00" },
  );
  const result = changeSessionTime(s, "c", "start", "11:00");
  expect(result.sessions.map((x) => [x.start, x.end])).toEqual([
    ["10:10", "10:40"],
    ["10:40", "11:00"],
    ["11:00", "11:30"],
    ["11:30", "12:00"],
  ]);
  expect(s.sessions[0].start).toBe("10:00");
});
it("逆算は進行中行にも伝搬し、実績は維持する", () => {
  const s = startSession(state(), "a", at("10:00"));
  s.sessions.push({ id: "c", title: "閉会", start: "11:10", end: "11:30" });
  const result = changeSessionTime(s, "c", "start", "10:50");
  expect(result.sessions[0]).toEqual(s.sessions[0]);
  expect(result.sessions[1]).toMatchObject({ start: "10:30", end: "10:50" });
  expect(result.records).toEqual(s.records);
  expect(changeSessionTime(s, "c", "start", "10:40").sessions[0]).toMatchObject(
    { start: "09:50", end: "10:20" },
  );
  expect(() => changeSessionTime(state(), "b", "start", "00:10")).toThrow();
});

describe("行の直前へのセッション追加", () => {
  it("空のタイトルと対象の開始時刻で挿入し、既存行は変更しない", () => {
    const s = state();
    const result = insertSessionBefore(s, "b");
    expect(result.sessions.map((x) => x.id)).toEqual([
      "a",
      expect.any(String),
      "b",
    ]);
    expect(result.sessions[1]).toMatchObject({
      title: "",
      start: "10:30",
      end: "10:30",
    });
    expect(result.sessions[0]).toEqual(s.sessions[0]);
    expect(result.sessions[2]).toEqual(s.sessions[1]);
    expect(validate(result).length).toBeGreaterThan(0);
    const named = {
      ...result,
      sessions: result.sessions.map((x, i) =>
        i === 1 ? { ...x, title: "追加" } : x,
      ),
    };
    expect(
      validate(changeSessionTime(named, result.sessions[1].id, "end", "10:50")),
    ).toEqual([]);
  });
  it("先頭にも挿入でき、実行済み行の前への挿入は禁止する", () => {
    const s = state();
    expect(insertSessionBefore(s, "a").sessions[0]).toMatchObject({
      title: "",
      start: "10:00",
      end: "10:00",
    });
    const running = startSession(s, "a", at("10:00"));
    expect(insertSessionBefore(running, "a")).toBe(running);
    expect(insertSessionBefore(running, "b").records).toEqual(running.records);
  });
});

it("開始時の全体進捗は開始実績と予定開始の差で、時間超過後も増えない", () => {
  const session = state().sessions[0],
    record = { id: "a", started: at("10:05") };
  expect(metrics(session, record, date, at("10:10")).startDelay).toBe(300000);
  expect(metrics(session, record, date, at("11:00")).startDelay).toBe(300000);
  expect(
    metrics(session, { id: "a", started: at("09:55") }, date, at("10:10"))
      .startDelay,
  ).toBe(-300000);
  expect(
    metrics(session, { id: "a", started: at("10:00") }, date, at("10:10"))
      .startDelay,
  ).toBe(0);
});

describe("中断と再開", () => {
  it("中断中は残り・経過・進捗を固定し、再開後は中断時間を除外する", () => {
    const s = startSession(state(), "a", at("10:00"));
    const paused = togglePause(s, at("10:10"));
    expect(
      metrics(paused.sessions[0], paused.records[0], date, at("10:20")),
    ).toMatchObject({ elapsed: 600000, remaining: 1200000 });
    expect(advance(paused, at("10:20"))).toBe(paused);
    const resumed = togglePause(paused, at("10:20"));
    expect(
      metrics(resumed.sessions[0], resumed.records[0], date, at("10:25")),
    ).toMatchObject({ elapsed: 900000, remaining: 900000, progress: 50 });
    expect(resumed.records[0].started).toBe(at("10:00"));
    const again = togglePause(resumed, at("10:25"));
    const final = togglePause(again, at("10:30"));
    expect(final.records[0].pausedMs).toBe(900000);
    expect(
      metrics(final.sessions[0], final.records[0], date, at("10:35")).elapsed,
    ).toBe(1200000);
  });
  it("超過時間も中断中は固定し、次のセッションへ中断時間を引き継がない", () => {
    const paused = togglePause(
      startSession(state(), "a", at("10:00")),
      at("10:35"),
    );
    expect(
      metrics(paused.sessions[0], paused.records[0], date, at("11:00"))
        .overtime,
    ).toBe(300000);
    const next = advance(togglePause(paused, at("11:00")), at("11:01"));
    expect(
      metrics(next.sessions[1], next.records[1], date, at("11:01")).elapsed,
    ).toBe(0);
  });
});

describe("保存時点からの自動復帰", () => {
  it("閉じていた時間を除外して最後の保存時点で再開する", () => {
    const running = startSession(state(), "a", at("10:00"));
    const saved = JSON.parse(JSON.stringify(checkpoint(running, at("10:12"))));
    const restored = restoreCheckpoint(saved, at("11:00"));
    expect(restored.status).toBe("running");
    expect(
      metrics(restored.sessions[0], restored.records[0], date, at("11:00")),
    ).toMatchObject({ elapsed: 720000, remaining: 1080000 });
    expect(
      metrics(restored.sessions[0], restored.records[0], date, at("11:01"))
        .remaining,
    ).toBe(1020000);
    expect(restored.records[0].started).toBe(at("10:00"));
    const again = restoreCheckpoint(
      checkpoint(restored, at("11:01")),
      at("12:00"),
    );
    expect(
      metrics(again.sessions[0], again.records[0], date, at("12:00")).remaining,
    ).toBe(1020000);
  });
  it("手動中断は維持し、再開時に閉じていた分も除外する", () => {
    const paused = togglePause(
      startSession(state(), "a", at("10:00")),
      at("10:10"),
    );
    const restored = restoreCheckpoint(
      checkpoint(paused, at("10:12")),
      at("11:00"),
    );
    expect(restored.records[0].pausedAt).toBe(at("10:10"));
    const resumed = togglePause(restored, at("11:00"));
    expect(
      metrics(resumed.sessions[0], resumed.records[0], date, at("11:01"))
        .elapsed,
    ).toBe(660000);
  });
  it("旧形式・開始前・終了済みは時間補正しない", () => {
    const idle = state();
    expect(
      restoreCheckpoint(checkpoint(idle, at("10:00")), at("11:00")),
    ).toEqual(idle);
    const running = startSession(state(), "a", at("10:00"));
    expect(restoreCheckpoint(running, at("11:00"))).toEqual(running);
    const ended = advance(running, at("10:10"), true);
    expect(
      restoreCheckpoint(checkpoint(ended, at("10:10")), at("11:00")),
    ).toEqual(ended);
  });
});

it("完了後の実績クリアは予定を維持して開始前へ戻し、最初から再実行できる", () => {
  const s = startSession(state(), "a", at("10:00"));
  const resumed = togglePause(togglePause(s, at("10:01")), at("10:02"));
  const finished = advance(advance(resumed, at("10:30")), at("11:00"));
  const cleared = clearResults(checkpoint(finished, at("11:00")));
  expect(cleared.status).toBe("idle");
  expect(cleared.records).toEqual([]);
  expect(cleared.sessions).toEqual(finished.sessions);
  expect(cleared.checkpointAt).toBeUndefined();
  expect(startSession(cleared, "a", at("12:00")).records).toEqual([
    { id: "a", started: at("12:00") },
  ]);
  const running = startSession(state(), "a", at("10:00"));
  expect(clearResults(running)).toBe(running);
});

describe("持ち時間選択による前後への伝搬", () => {
  const three = () => {
    const s = state();
    s.sessions.push({ id: "c", title: "閉会", start: "10:50", end: "11:10" });
    return s;
  };
  it.each([
    [
      "start",
      "10:40",
      true,
      [
        ["10:10", "10:40"],
        ["10:40", "11:00"],
        ["11:00", "11:20"],
      ],
    ],
    [
      "start",
      "10:40",
      false,
      [
        ["10:10", "10:40"],
        ["10:40", "10:50"],
        ["10:50", "11:10"],
      ],
    ],
    [
      "end",
      "11:00",
      true,
      [
        ["10:10", "10:40"],
        ["10:40", "11:00"],
        ["11:00", "11:20"],
      ],
    ],
    [
      "end",
      "11:00",
      false,
      [
        ["10:00", "10:30"],
        ["10:30", "11:00"],
        ["11:00", "11:20"],
      ],
    ],
  ] as const)("%s を %s に変更（維持=%s）", (field, value, keep, expected) => {
    const s = three();
    const result = changeSessionTime(s, "b", field, value, keep);
    expect(result.sessions.map((r) => [r.start, r.end])).toEqual(expected);
    expect(validate(result)).toEqual([]);
    expect(result.sessions[0].end).toBe(result.sessions[1].start);
    expect(result.sessions[1].end).toBe(result.sessions[2].start);
    expect(s.sessions[1].start).toBe("10:30");
  });
  it("完了行・進行中行にも選択結果を伝搬し、実績と状態を維持する", () => {
    const running = advance(
      startSession(three(), "a", at("10:00")),
      at("10:30"),
    );
    const result = changeSessionTime(running, "b", "end", "11:00", true);
    expect(result.sessions.map((r) => [r.start, r.end])).toEqual([
      ["10:10", "10:40"],
      ["10:40", "11:00"],
      ["11:00", "11:20"],
    ]);
    expect(result.records).toEqual(running.records);
    expect(result.status).toBe("running");
    expect(validate(result)).toEqual([]);
    const fromCompleted = changeSessionTime(
      running,
      "a",
      "end",
      "10:20",
      false,
    );
    expect(fromCompleted.sessions[1]).toMatchObject({
      start: "10:20",
      end: "10:40",
    });
    expect(fromCompleted.records).toEqual(running.records);
  });
  it("持ち時間ゼロの追加行は維持できず、維持しないなら設定できる", () => {
    const s = insertSessionBefore(state(), "b");
    const id = s.sessions[1].id;
    expect(() => changeSessionTime(s, id, "end", "10:40", true)).toThrow();
    const result = changeSessionTime(s, id, "end", "10:40", false);
    expect(result.sessions.map((r) => [r.start, r.end])).toEqual([
      ["10:00", "10:30"],
      ["10:30", "10:40"],
      ["10:40", "11:00"],
    ]);
  });
});

it("全完了後も予定を変更でき、完了状態・実績・中断情報は変えない", () => {
  const started = startSession(state(), "a", at("10:00"));
  const paused = togglePause(togglePause(started, at("10:05")), at("10:06"));
  const ended = advance(advance(paused, at("10:30")), at("11:00"));
  const result = changeSessionTime(ended, "b", "end", "11:00", true);
  expect(result.status).toBe("ended");
  expect(result.records).toEqual(ended.records);
  expect(result.sessions.map((s) => [s.start, s.end])).toEqual([
    ["10:10", "10:40"],
    ["10:40", "11:00"],
  ]);
  expect(validate(result)).toEqual([]);
});

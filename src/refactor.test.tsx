import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clockMinutes, clockTime } from "./clock";
import {
  appendSession,
  checkpoint,
  initial,
  KEY,
  load,
  metrics,
  validate,
  startSession,
  timestamp,
  type State,
} from "./model";
import { Dashboard } from "./components/Dashboard";
import { ScheduleTable } from "./components/ScheduleTable";

// UI分割後も、業務上の表示と保存形式が変わっていないことを確認する。
const fixture = (): State => ({
  ...initial(),
  date: "2026-11-28",
  sessions: [
    { id: "a", title: "講演 <日本語>", start: "10:00", end: "10:30" },
    { id: "b", title: "質疑", start: "10:30", end: "10:50" },
  ],
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("共通の時刻変換と末尾追加", () => {
  it("同日内の全1440分を欠損なく往復する", () => {
    for (let m = 0; m < 1440; m++) expect(clockMinutes(clockTime(m))).toBe(m);
  });
  it.each([-1, 1440, NaN, 1.5])("範囲外の分 %s を丸めず拒否する", (value) =>
    expect(() => clockTime(value)).toThrow(),
  );
  it("追加時に既存予定と実績を保ち、空表と23:59を従来どおり扱う", () => {
    const s = fixture(),
      result = appendSession(s);
    expect(result.sessions.at(-1)).toMatchObject({
      title: "",
      start: "10:50",
      end: "11:20",
    });
    expect(s.sessions).toHaveLength(2);
    expect(result.records).toEqual(s.records);
    expect(appendSession({ ...s, sessions: [] }).sessions[0]).toMatchObject({
      start: "10:00",
      end: "10:30",
    });
    expect(
      appendSession({
        ...s,
        sessions: [{ ...s.sessions[0], end: "23:59" }],
      }).sessions.at(-1),
    ).toMatchObject({ start: "23:59", end: "23:59" });
    const ended = { ...s, status: "ended" as const };
    expect(appendSession(ended)).toBe(ended);
  });
});
describe("保存形式の互換性", () => {
  it.each(["", "　 "])(
    "イベント名 %j は空でも検証・保存・復元できる",
    (name) => {
      const s = { ...fixture(), name };
      expect(validate(s)).toEqual([]);
      vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(s) });
      expect(load()).toEqual({ state: s, error: "" });
      expect(initial().name).toBe("");
    },
  );
  it("保存済み実績をload経由で復元し、閉じていた時間を除外する", () => {
    const s = fixture(),
      started = timestamp(s.date, "10:00");
    const running = startSession(s, "a", started);
    vi.spyOn(Date, "now").mockReturnValue(started + 3600000);
    const getItem = vi.fn(() =>
      JSON.stringify(checkpoint(running, started + 600000)),
    );
    vi.stubGlobal("localStorage", { getItem });
    const result = load();
    expect(result.error).toBe("");
    expect(getItem).toHaveBeenCalledWith(KEY);
    expect(result.state.records[0].started).toBe(started);
    expect(
      metrics(
        result.state.sessions[0],
        result.state.records[0],
        result.state.date,
        Date.now(),
      ).elapsed,
    ).toBe(600000);
  });
  it("旧保存形式は読め、破損した保存データは通知する", () => {
    const s = fixture();
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(s) });
    expect(load()).toEqual({ state: s, error: "" });
    vi.stubGlobal("localStorage", { getItem: () => "{broken" });
    expect(load().error).not.toBe("");
  });
});
describe("表示コンポーネントの回帰確認", () => {
  const noop = () => {};
  it("開始前と完了後の見出し・ボタンを維持する", () => {
    const props = {
      now: timestamp("2026-11-28", "09:50"),
      editing: false,
      onStart: noop,
      onStep: noop,
      onClear: noop,
      onPause: noop,
      onBack: noop,
    };
    const before = renderToStaticMarkup(
      <Dashboard {...props} state={fixture()} />,
    );
    expect(before).toContain("セッション開始前");
    expect(before).toContain("予定開始まで");
    expect(before).toContain("セッションを開始");
    expect(before).not.toContain("実績クリア");
    expect(before).not.toContain("セッションに戻る");
    const done = {
      ...fixture(),
      status: "ended" as const,
      records: [{ id: "a", started: 1, ended: 2 }],
    };
    const after = renderToStaticMarkup(<Dashboard {...props} state={done} />);
    expect(after).toContain("全セッションが終了しました");
    expect(after).toContain("実績クリア");
    expect(after).toContain("最後のセッションに戻る");
  });
  it("先頭行では戻れず、2件目以降は中断中でも戻れ、編集時は無効になる", () => {
    const s = fixture();
    s.status = "running";
    s.records = [{ id: "a", started: 0 }];
    const props = {
      state: s,
      now: 1000,
      editing: false,
      onStart: noop,
      onStep: noop,
      onClear: noop,
      onPause: noop,
      onBack: noop,
    };
    expect(renderToStaticMarkup(<Dashboard {...props} />)).not.toContain(
      "セッションに戻る",
    );
    s.records = [
      { id: "a", started: 0, ended: 1000 },
      { id: "b", started: 1000, pausedAt: 2000 },
    ];
    const html = renderToStaticMarkup(<Dashboard {...props} />);
    expect(html).toContain("前セッションへ戻る");
    expect(
      html.match(/<button class="end previous-session"[^>]*>/)?.[0],
    ).not.toContain("disabled");
    const editing = renderToStaticMarkup(
      <Dashboard {...props} editing={true} />,
    );
    expect(
      editing.match(/<button class="end previous-session"[^>]*>/)?.[0],
    ).toContain("disabled");
  });
  it("列順・実績の分表示・タイトルのエスケープを維持する", () => {
    const s = fixture();
    s.records = [
      {
        id: "a",
        started: timestamp(s.date, "10:01"),
        ended: timestamp(s.date, "10:25"),
      },
    ];
    s.status = "running";
    const html = renderToStaticMarkup(
      <ScheduleTable
        state={s}
        sessions={s.sessions}
        editing={false}
        onUpdate={noop}
        onMove={noop}
        onDelete={noop}
        onInsert={noop}
      />,
    );
    expect(html.indexOf("開始時間")).toBeLessThan(html.indexOf("終了時間"));
    expect(html.indexOf("終了時間")).toBeLessThan(
      html.indexOf("セッションタイトル"),
    );
    expect(html).toContain("10:01");
    expect(html).toContain("10:25");
    expect(html).toContain('<td class="elapsed-time">24:00</td>');
    expect(html.indexOf("状態 / 操作")).toBeLessThan(html.indexOf("経過時間"));
    expect(html.match(/<th>/g)).toHaveLength(6);
    expect(html).toContain("講演 &lt;日本語&gt;");
    expect(html).not.toContain("開始 →");
  });
  it.each([
    { duration: 90000, pausedMs: undefined, expected: "01:30" },
    { duration: 180000, pausedMs: 90000, expected: "01:30" },
    { duration: 3661000, pausedMs: 0, expected: "01:01:01" },
    { duration: 500, pausedMs: 0, expected: "00:00" },
  ])(
    "完了実績の経過時間を表示する（$duration ms、中断 $pausedMs ms）",
    ({ duration, pausedMs, expected }) => {
      const s = fixture();
      const started = timestamp(s.date, "10:00");
      s.records = [{ id: "a", started, ended: started + duration, pausedMs }];
      s.status = "ended";
      // 予定の持ち時間や編集状態によらず、計測済みの実績を表示する。
      s.sessions[0].end = "10:05";
      for (const editing of [false, true]) {
        const html = renderToStaticMarkup(
          <ScheduleTable
            state={s}
            sessions={s.sessions}
            editing={editing}
            onUpdate={noop}
            onMove={noop}
            onDelete={noop}
            onInsert={noop}
          />,
        );
        expect(html).toContain(`<td class="elapsed-time">${expected}</td>`);
        expect(html).toContain('<td class="elapsed-time">—</td>');
      }
    },
  );
  it.each([false, true])(
    "未完了の行に完了実績を表示しない（中断 %s）",
    (paused) => {
      const s = fixture();
      const started = timestamp(s.date, "10:00");
      s.status = "running";
      s.records = [
        { id: "a", started, ...(paused ? { pausedAt: started + 1000 } : {}) },
      ];
      const html = renderToStaticMarkup(
        <ScheduleTable
          state={s}
          sessions={s.sessions}
          editing={false}
          onUpdate={noop}
          onMove={noop}
          onDelete={noop}
          onInsert={noop}
        />,
      );
      expect(html).toContain(paused ? "中断中" : "進行中");
      expect(html).toContain("未開始");
      expect(html.match(/<td class="elapsed-time">—<\/td>/g)).toHaveLength(2);
    },
  );
});

it("全データ初期化は空の予定表になり、再読み込みでもサンプルを復活させない", () => {
  const empty = initial();
  expect(empty.sessions).toEqual([]);
  expect(empty.records).toEqual([]);
  expect(empty.status).toBe("idle");
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(empty) });
  expect(load()).toEqual({ state: empty, error: "" });
  vi.stubGlobal("localStorage", { getItem: () => null });
  expect(load().state.sessions).toEqual([]);
  expect(appendSession(empty).sessions[0]).toMatchObject({
    title: "",
    start: "10:00",
    end: "10:30",
  });
});

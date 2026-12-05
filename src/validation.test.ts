import { describe, expect, it } from "vitest";
import {
  changeSessionTime,
  compactSchedule,
  insertSessionBefore,
  validate,
  type State,
} from "./model";
import { scheduleUrl } from "./share";
const fixture = (): State => ({
  version: 1,
  name: "検証",
  date: "2026-11-28",
  status: "idle",
  records: [],
  sessions: [
    { id: "a", title: "A", start: "10:00", end: "10:30" },
    { id: "b", title: "B", start: "10:30", end: "11:00" },
    { id: "c", title: "C", start: "11:00", end: "11:30" },
  ],
});

describe("不整合の検証一覧", () => {
  it.each([
    [
      "空タイトル",
      (s: State) => {
        s.sessions[0].title = "";
      },
    ],
    [
      "空白タイトル",
      (s: State) => {
        s.sessions[0].title = "　 \n";
      },
    ],
    [
      "空時刻",
      (s: State) => {
        s.sessions[0].start = "";
      },
    ],
    [
      "時範囲外",
      (s: State) => {
        s.sessions[0].start = "24:00";
      },
    ],
    [
      "分範囲外",
      (s: State) => {
        s.sessions[0].end = "10:60";
      },
    ],
    [
      "ゼロ分",
      (s: State) => {
        s.sessions[0].end = "10:00";
      },
    ],
    [
      "終了が前",
      (s: State) => {
        s.sessions[0].end = "09:59";
      },
    ],
    [
      "隙間",
      (s: State) => {
        s.sessions[1].start = "10:31";
      },
    ],
    [
      "重複",
      (s: State) => {
        s.sessions[1].start = "10:29";
      },
    ],
    [
      "順序逆転",
      (s: State) => {
        s.sessions.reverse();
      },
    ],
    [
      "全行削除",
      (s: State) => {
        s.sessions = [];
      },
    ],
    [
      "存在しない基準日",
      (s: State) => {
        s.date = "2026-02-30";
      },
    ],
  ] as const)("%s は適用・URLコピーの検証で拒否する", async (_, mutate) => {
    const s = fixture();
    mutate(s);
    expect(validate(s).length).toBeGreaterThan(0);
    await expect(scheduleUrl("https://example.com/", s)).rejects.toThrow();
  });
  it("未入力行のエラーは他のタイトルを直しても残り、修正後に消える", () => {
    const s = insertSessionBefore(fixture(), "b");
    const id = s.sessions[1].id;
    expect(validate(s).length).toBeGreaterThan(1);
    s.sessions[0].title = "変更";
    expect(validate(s).length).toBeGreaterThan(1);
    s.sessions[1].title = "追加";
    expect(validate(s).length).toBeGreaterThan(0);
    expect(validate(changeSessionTime(s, id, "end", "10:40", false))).toEqual(
      [],
    );
  });
  it("日付またぎを伴う並べ替えは入力を破壊せず拒否する", () => {
    const s = fixture();
    s.sessions[0] = { ...s.sessions[0], start: "23:00", end: "23:30" };
    const before = JSON.stringify(s);
    expect(() =>
      compactSchedule(s, [s.sessions[1], s.sessions[2], s.sessions[0]]),
    ).toThrow();
    expect(JSON.stringify(s)).toBe(before);
  });
  it("23:59終了は許可し、前日と翌日への伝搬を拒否する", () => {
    const s = fixture();
    expect(validate(changeSessionTime(s, "c", "end", "23:59", false))).toEqual(
      [],
    );
    expect(() => changeSessionTime(s, "a", "start", "23:00", true)).toThrow();
    expect(() => changeSessionTime(s, "c", "end", "00:30", true)).toThrow();
  });
});

it("各行・開始終了・維持有無・全1440分の変更が有効な予定か明示エラーに収まる", () => {
  const s = fixture();
  const original = JSON.stringify(s);
  let success = 0;
  let rejected = 0;
  for (const row of s.sessions)
    for (const field of ["start", "end"] as const)
      for (const keep of [false, true])
        for (let minute = 0; minute < 1440; minute++) {
          const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
          let result: State;
          try {
            result = changeSessionTime(s, row.id, field, time, keep);
          } catch (error) {
            expect(error).toBeInstanceOf(Error);
            expect((error as Error).message.length).toBeGreaterThan(0);
            rejected++;
            continue;
          }
          expect(validate(result)).toEqual([]);
          expect(result.sessions.find((r) => r.id === row.id)![field]).toBe(
            time,
          );
          expect(result.records).toEqual(s.records);
          expect(result.status).toBe(s.status);
          for (let i = 0; i < s.sessions.length; i++)
            if (keep || s.sessions[i].id !== row.id) {
              const duration = (start: string, end: string) =>
                Date.parse(`2026-11-28T${end}:00`) -
                Date.parse(`2026-11-28T${start}:00`);
              expect(
                duration(result.sessions[i].start, result.sessions[i].end),
              ).toBe(duration(s.sessions[i].start, s.sessions[i].end));
            }
          success++;
        }
  expect(success + rejected).toBe(17280);
  expect(success).toBeGreaterThan(0);
  expect(rejected).toBeGreaterThan(0);
  expect(JSON.stringify(s)).toBe(original);
}, 20000);

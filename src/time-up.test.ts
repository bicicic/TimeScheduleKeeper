import { describe, expect, it } from "vitest";
import { metrics, timestamp } from "./model";
import { shouldNotifyTimeUp, type CountdownSnapshot } from "./time-up";

const snapshot = (
  remaining: number | null,
  active = true,
  sessionKey: string | null = "a:1000",
): CountdownSnapshot => ({ remaining, active, sessionKey });

describe("時間切れの背景通知", () => {
  it("残り1秒からゼロに変わる瞬間に一度だけ通知する", () => {
    const sequence = [1000, 750, 500, 250, 0, 0, 0, 0];
    let previous: CountdownSnapshot | null = null;
    const notifications = sequence.map((remaining) => {
      const current = snapshot(remaining);
      const notify = shouldNotifyTimeUp(previous, current);
      previous = current;
      return notify;
    });
    expect(notifications).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
  });
  it("タイマー更新がゼロを飛び越して超過した場合も通知する", () => {
    const date = "2026-11-28";
    const started = timestamp(date, "10:00");
    const session = { id: "a", title: "講演", start: "10:00", end: "10:01" };
    const record = { id: "a", started };
    const before = metrics(session, record, date, started + 59900);
    const after = metrics(session, record, date, started + 60400);
    expect(after.overtime).toBe(400);
    expect(
      shouldNotifyTimeUp(snapshot(before.remaining), snapshot(after.remaining)),
    ).toBe(true);
  });
  it.each([
    ["初回・再読み込みで既に超過", null, snapshot(0)],
    ["超過中の更新", snapshot(0), snapshot(0)],
    ["次セッションへの切り替え", snapshot(1000), snapshot(0, true, "b:2000")],
    ["戻った先が既に超過", snapshot(1000, true, "b:2000"), snapshot(0)],
    ["同じセッションを新しく開始", snapshot(1000), snapshot(0, true, "a:3000")],
    ["中断中", snapshot(1000), snapshot(0, false)],
    ["超過状態で再開", snapshot(0, false), snapshot(0)],
    ["完了後", snapshot(1000), snapshot(0, false)],
    ["開始前", snapshot(null, false, null), snapshot(null, false, null)],
  ] as const)("%s では通知しない", (_, previous, current) => {
    expect(shouldNotifyTimeUp(previous, current)).toBe(false);
  });
  it("持ち時間の短縮で通知し、延長後に再度ゼロになった場合は通知する", () => {
    expect(shouldNotifyTimeUp(snapshot(60000), snapshot(0))).toBe(true);
    expect(shouldNotifyTimeUp(snapshot(0), snapshot(60000))).toBe(false);
    expect(shouldNotifyTimeUp(snapshot(60000), snapshot(0))).toBe(true);
  });
  it("残り時間を保って中断・再開した後も、実際の時間切れで通知する", () => {
    expect(shouldNotifyTimeUp(snapshot(1000), snapshot(1000, false))).toBe(
      false,
    );
    expect(shouldNotifyTimeUp(snapshot(1000, false), snapshot(1000))).toBe(
      false,
    );
    expect(shouldNotifyTimeUp(snapshot(1000), snapshot(0))).toBe(true);
  });
});

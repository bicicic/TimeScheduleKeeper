/** 予定時刻は同日内の24時間表記に統一する。 */
export const isClockTime = (value: string): boolean =>
  /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** 日付・タイムゾーンに依存しない分単位の値へ変換する。 */
export function clockMinutes(
  value: string,
  message = "開始・終了時刻を正しく入力してください。",
): number {
  if (!isClockTime(value)) throw new Error(message);
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

/** 日付をまたぐ変更は丸めず、呼び出し元にエラーとして返す。 */
export function clockTime(
  minutes: number,
  message = "変更後の予定が同日内に収まりません。",
): string {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1439)
    throw new Error(message);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

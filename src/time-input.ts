/** 数字3〜4桁または H:mm / HH:mm を24時間表記へ揃える。 */
export function normalizeTimeInput(value: string): string | null {
  const text = value
    .trim()
    .replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10))
    .replace(/：/g, ":");
  const match =
    /^(\d{1,2}):(\d{2})$/.exec(text) ?? /^(\d{1,2})(\d{2})$/.exec(text);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

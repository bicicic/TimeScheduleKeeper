import { clockMinutes, clockTime } from "./clock";
import {
  localDate,
  newSession,
  validate,
  type Session,
  type State,
} from "./model";

const MAX_PAYLOAD = 64000;
/** URLは外部入力として型・行数・連続性を検証し、内部IDや実績を受け入れない。 */
export function readScheduleQuery(
  search: string,
): Pick<State, "name" | "sessions"> | null {
  const params = new URLSearchParams(search);
  if (!params.has("schedule")) return null;
  if (params.getAll("schedule").length !== 1)
    throw new Error("schedule パラメーターは1つだけ指定してください。");
  const raw = params.get("schedule")!;
  if (raw.length > MAX_PAYLOAD)
    throw new Error("URLの予定データが長すぎます。");
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("URLの予定データを読み取れません。");
  }
  if (!payload || payload.v !== 2)
    throw new Error("対応していない予定データです。");
  // n件のセッションをn+1個の境界時刻で表し、隣接行の同じ時刻を重複させない。
  if (
    !Array.isArray(payload.s) ||
    !payload.s.length ||
    payload.s.length > 500 ||
    !Array.isArray(payload.t) ||
    payload.t.length !== payload.s.length + 1 ||
    !payload.s.every((title: unknown) => typeof title === "string") ||
    !payload.t.every(
      (minute: unknown) =>
        typeof minute === "number" &&
        Number.isInteger(minute) &&
        minute >= 0 &&
        minute <= 1439,
    ) ||
    (payload.n !== undefined && typeof payload.n !== "string")
  )
    throw new Error("短縮URLの予定データの形式が正しくありません。");
  const sessions: Session[] = payload.s.map((title: string, index: number) => ({
    ...newSession(clockTime(payload.t[index]), clockTime(payload.t[index + 1])),
    title,
  }));
  const candidate: State = {
    version: 1,
    name: payload.n ?? "",
    date: localDate(),
    sessions,
    records: [],
    status: "idle",
  };
  const errors = validate(candidate);
  if (errors.length) throw new Error(errors.join(" "));
  return { name: candidate.name, sessions };
}
/** イベント名・タイトル・予定時刻を共有し、URLのパスや他のクエリーを維持する。 */
export function scheduleUrl(base: string, state: State): string {
  const errors = validate(state);
  if (errors.length) throw new Error(errors.join(" "));
  const payload = JSON.stringify({
    v: 2,
    // 時刻は00:00からの分数にし、コロンや繰り返しのキーも省く。
    t: [
      clockMinutes(state.sessions[0].start),
      ...state.sessions.map((s) => clockMinutes(s.end)),
    ],
    s: state.sessions.map((s) => s.title),
    ...(state.name ? { n: state.name } : {}),
  });
  if (state.sessions.length > 500 || payload.length > MAX_PAYLOAD)
    throw new Error("URLに含める予定データが長すぎます。");
  const url = new URL(base);
  url.searchParams.set("schedule", payload);
  return url.toString();
}

/** 有効なURLを保存済み予定より優先する。不正なら既存データを維持する。 */
export function loadScheduleUrl(
  search: string,
  fallback: () => { state: State; error: string },
): { state: State; error: string; imported: boolean } {
  try {
    const schedule = readScheduleQuery(search);
    if (schedule)
      return {
        state: {
          version: 1,
          name: schedule.name,
          date: localDate(),
          sessions: schedule.sessions,
          records: [],
          status: "idle",
        },
        error: "",
        imported: true,
      };
    return { ...fallback(), imported: false };
  } catch (error) {
    const saved = fallback();
    return {
      ...saved,
      error: [
        error instanceof Error ? error.message : "URLを読み込めませんでした。",
        saved.error,
      ]
        .filter(Boolean)
        .join(" "),
      imported: false,
    };
  }
}

/** 入力された名前とURLをHTMLとして解釈させず、リンクの文字・属性として扱う。 */
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );

export function scheduleClipboardData(base: string, state: State) {
  const text = scheduleUrl(base, state);
  const name = state.name.trim();
  const label = name ? `タイムスケジュール ：${name}` : "タイムスケジュール";
  return {
    text,
    html: `<a href="${escapeHtml(text)}">${escapeHtml(label)}</a>`,
  };
}

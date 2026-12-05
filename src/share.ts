import { clockMinutes, clockTime } from "./clock";
import {
  localDate,
  newSession,
  validate,
  type Session,
  type State,
} from "./model";

const MAX_PAYLOAD = 64000;
const MAX_URL_LENGTH = 2048;

/** JSONをUTF-8でDEFLATE圧縮し、URLで安全なBase64表記にする。 */
async function deflateToBase64Url(value: string): Promise<string> {
  if (typeof CompressionStream === "undefined")
    throw new Error("このブラウザーは予定表URLの圧縮に対応していません。");
  const stream = new Blob([value])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/** Base64URLを復号し、展開後のサイズを制限してからUTF-8に戻す。 */
async function inflateFromBase64Url(value: string): Promise<string> {
  if (value.length > MAX_PAYLOAD)
    throw new Error("URLの予定データが長すぎます。");
  if (typeof DecompressionStream === "undefined")
    throw new Error("このブラウザーは予定表URLの展開に対応していません。");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.length;
      if (size > MAX_PAYLOAD) {
        await reader.cancel();
        throw new Error("展開後の予定データが上限を超えています。");
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(output);
}
/** URLは外部入力として型・行数・連続性を検証し、内部IDや実績を受け入れない。 */
export async function readScheduleQuery(
  search: string,
): Promise<Pick<State, "name" | "sessions"> | null> {
  const params = new URLSearchParams(search);
  if (!params.has("schedule")) return null;
  if (params.getAll("schedule").length !== 1)
    throw new Error("schedule パラメーターは1つだけ指定してください。");
  const raw = params.get("schedule")!;
  if (raw.length > MAX_PAYLOAD)
    throw new Error("URLの予定データが長すぎます。");
  let json = raw;
  if (raw.startsWith("z1.")) {
    try {
      json = await inflateFromBase64Url(raw.slice(3));
    } catch (error) {
      throw new Error(
        error instanceof Error ? error.message : "圧縮データを展開できません。",
      );
    }
  }
  let payload;
  try {
    payload = JSON.parse(json);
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
export async function scheduleUrl(base: string, state: State): Promise<string> {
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
  const compressed = await deflateToBase64Url(payload);
  const url = new URL(base);
  url.searchParams.set("schedule", `z1.${compressed}`);
  if (url.href.length > MAX_URL_LENGTH)
    throw new Error(
      `予定表URLが長すぎます（${url.href.length}文字）。2,048文字以内にしてください。`,
    );
  return url.toString();
}

/** 有効なURLを保存済み予定より優先する。不正なら既存データを維持する。 */
export async function loadScheduleUrl(
  search: string,
  fallback: () => { state: State; error: string },
): Promise<{ state: State; error: string; imported: boolean }> {
  try {
    const schedule = await readScheduleQuery(search);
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

export async function scheduleClipboardData(base: string, state: State) {
  const text = await scheduleUrl(base, state);
  const name = state.name.trim();
  const label = name ? `タイムスケジュール ：${name}` : "タイムスケジュール";
  return {
    text,
    html: `<a href="${escapeHtml(text)}">${escapeHtml(label)}</a>`,
  };
}

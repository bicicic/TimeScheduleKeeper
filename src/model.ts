import { clockMinutes, clockTime, isClockTime } from "./clock";

/** 予定時刻は実績から独立して保持する。並べ替えでもIDは維持する。 */
export interface Session {
  id: string;
  title: string;
  start: string;
  end: string;
}
/** 中断時間を累積し、予定変更や再読み込みでも開始・終了実績を保持する。 */
export interface RecordEntry {
  id: string;
  started: number;
  ended?: number;
  pausedAt?: number;
  pausedMs?: number;
}
/** versionは保存形式の互換性確認に使用する。 */
export interface State {
  version: 1;
  name: string;
  date: string;
  sessions: Session[];
  records: RecordEntry[];
  status: "idle" | "running" | "ended";
  checkpointAt?: number;
}
export const KEY = "time-schedule-keeper.v1";
export const localDate = (value = Date.now()) => {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const newSession = (start = "10:00", end = "10:30"): Session => ({
  id: crypto.randomUUID(),
  title: "",
  start,
  end,
});
/** 初回利用・全データ初期化ではサンプルを入れず、空の予定表から始める。 */
export const initial = (): State => ({
  version: 1,
  name: "イベント",
  date: localDate(),
  sessions: [],
  records: [],
  status: "idle",
});
export const timestamp = (date: string, time: string) =>
  new Date(`${date}T${time}:00`).getTime();
/** 下書きの全体検証。追加直後の未入力・0分も検出し、適用を防ぐ。 */
export function validate(state: State, allowGaps = false): string[] {
  const errors: string[] = [];
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(state.date) ||
    !Number.isFinite(timestamp(state.date, "00:00")) ||
    localDate(timestamp(state.date, "00:00")) !== state.date
  )
    errors.push("基準日が正しくありません。");
  if (!state.sessions.length)
    errors.push("セッションを1件以上追加してください。");
  state.sessions.forEach((s, i) => {
    if (!s.title.trim())
      errors.push(`${i + 1}行目：タイトルを入力してください。`);
    if (![s.start, s.end].every(isClockTime))
      errors.push(`${i + 1}行目：開始・終了時刻を入力してください。`);
    else if (s.end <= s.start)
      errors.push(`${i + 1}行目：終了は開始より後にしてください。`);
    if (i && s.start < state.sessions[i - 1].end)
      errors.push(
        `${i + 1}行目：前のセッションと重複しています。開始時刻順に並べてください。`,
      );
    if (!allowGaps && i && s.start > state.sessions[i - 1].end)
      errors.push(`${i + 1}行目：前の終了時刻と開始時刻を一致させてください。`);
  });
  return errors;
}
/** 中断・ページを閉じていた時間を除いた経過時間を、タイマーと完了実績で共用する。 */
export function elapsedTime(record: RecordEntry, now: number): number {
  return Math.max(
    0,
    (record.pausedAt ?? record.ended ?? now) -
      record.started -
      (record.pausedMs ?? 0),
  );
}

/** 表示値はタイムスタンプから算出し、タイマーの呼び出し回数に依存しない。 */
export function metrics(
  session: Session,
  record: RecordEntry,
  date: string,
  now: number,
) {
  const at = record.ended ?? now;
  const duration =
    timestamp(date, session.end) - timestamp(date, session.start);
  const elapsed = elapsedTime(record, now);
  const remaining = Math.max(0, duration - elapsed);
  return {
    startDelay: record.started - timestamp(date, session.start),
    elapsed,
    remaining,
    overtime: Math.max(0, elapsed - duration),
    over: elapsed >= duration,
    progress: Math.min(100, Math.max(0, (elapsed / duration) * 100)),
    delay:
      at +
      (record.ended === undefined ? remaining : 0) -
      timestamp(date, session.end),
  };
}
/** 時間差の絶対値を表示用に整形する。符号は表示側が意味に合わせて付ける。 */
export function format(ms: number): string {
  const seconds = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(seconds / 3600),
    m = Math.floor(seconds / 60) % 60,
    s = seconds % 60;
  return `${h ? `${String(h).padStart(2, "0")}:` : ""}${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
/** 先頭行だけを開始し、開催日の代わりに端末の当日を基準日にする。 */
export function startSession(state: State, id: string, now: number): State {
  if (
    state.status !== "idle" ||
    validate(state).length ||
    state.sessions[0]?.id !== id
  )
    return state;
  return {
    ...state,
    date: localDate(now),
    status: "running",
    records: [{ id, started: now }],
  };
}
/** 完了と次の開始を同時刻で記録する。中断中や直後の連打では遷移しない。 */
export function advance(state: State, now: number, finish = false): State {
  if (state.status !== "running") return state;
  const current = state.records.at(-1)!;
  if (current.pausedAt !== undefined) return state;
  if (now - current.started < 500) return state;
  const next =
    state.sessions[state.sessions.findIndex((s) => s.id === current.id) + 1];
  const records = state.records.map((r) =>
    r.id === current.id ? { ...r, ended: now } : r,
  );
  return finish || !next
    ? { ...state, records, status: "ended" }
    : { ...state, records: [...records, { id: next.id, started: now }] };
}

/** 直前の遷移を取り消す。離れていた時間は除外し、元の開始実績と経過を保つ。 */
export function returnToPreviousSession(state: State, now: number): State {
  if (state.status === "idle") return state;
  const index = state.records.length - (state.status === "ended" ? 1 : 2);
  const previous = state.records[index];
  if (!previous || previous.ended === undefined) return state;
  const paused = state.records.at(-1)?.pausedAt !== undefined;
  const resumed: RecordEntry = {
    ...previous,
    ended: undefined,
    pausedAt: paused ? now : undefined,
    pausedMs: (previous.pausedMs ?? 0) + Math.max(0, now - previous.ended),
  };
  // 現在行以降の実績を取り消すため、次へ進む際は改めて開始時刻を記録する。
  const { checkpointAt: _, ...rest } = state;
  return {
    ...rest,
    status: "running",
    records: [...state.records.slice(0, index), resumed],
  };
}
/** 保存形式と実績の対応を検証して復元する。旧データの隙間は読み込み時のみ許容する。 */
export function load(): { state: State; error: string } {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { state: initial(), error: "" };
    const s = JSON.parse(raw) as State;
    if (
      s.version !== 1 ||
      typeof s.name !== "string" ||
      !Array.isArray(s.sessions) ||
      !Array.isArray(s.records) ||
      !["idle", "running", "ended"].includes(s.status)
    )
      throw Error();
    if (
      s.sessions.some(
        (r) =>
          !r ||
          typeof r.id !== "string" ||
          typeof r.title !== "string" ||
          typeof r.start !== "string" ||
          typeof r.end !== "string",
      ) ||
      new Set(s.sessions.map((r) => r.id)).size !== s.sessions.length
    )
      throw Error();
    if (
      s.records.some(
        (r) =>
          !s.sessions.some((x) => x.id === r.id) ||
          !Number.isFinite(r.started) ||
          (r.ended !== undefined && !Number.isFinite(r.ended)),
      ) ||
      new Set(s.records.map((r) => r.id)).size !== s.records.length
    )
      throw Error();
    if (
      s.records.some(
        (r) =>
          (r.pausedMs !== undefined &&
            (!Number.isFinite(r.pausedMs) || r.pausedMs < 0)) ||
          (r.pausedAt !== undefined &&
            (!Number.isFinite(r.pausedAt) ||
              r.pausedAt < r.started ||
              r.ended !== undefined)),
      )
    )
      throw Error();
    if (
      s.status !== "idle" &&
      (validate(s, true).length ||
        !s.records.length ||
        s.records.some(
          (r, i) => i < s.records.length - 1 && r.ended === undefined,
        ) ||
        (s.status === "running"
          ? s.records.at(-1)!.ended !== undefined
          : s.records.at(-1)!.ended === undefined))
    )
      throw Error();
    if (s.checkpointAt !== undefined && !Number.isFinite(s.checkpointAt))
      throw Error();
    return { state: restoreCheckpoint(s, Date.now()), error: "" };
  } catch {
    return {
      state: initial(),
      error: "保存データを読み込めませんでした。初期の予定を表示しています。",
    };
  }
}

/** 開始前の待ち時間は当日の予定開始を基準にし、過ぎた場合は負値を返す。 */
export function untilStart(session: Session, now: number): number {
  return timestamp(localDate(now), session.start) - now;
}

/** 並べ替え・削除後、実行中までを固定して未開始の持ち時間を連続配置する。 */
export function compactSchedule(state: State, sessions: Session[]): State {
  const minutes = (value: string) =>
    clockMinutes(value, "時刻を正しく入力してから順序変更・削除してください。");
  const time = clockTime;
  const current = state.records.at(-1);
  const fixedCount = current
    ? state.sessions.findIndex((s) => s.id === current.id) + 1
    : 0;
  if (
    state.status === "ended" ||
    state.sessions.slice(0, fixedCount).some((s, i) => sessions[i]?.id !== s.id)
  )
    throw new Error("進行中・完了済みのセッションは移動・削除できません。");
  let cursor = minutes(
    fixedCount
      ? state.sessions[fixedCount - 1].end
      : (state.sessions[0]?.start ?? "10:00"),
  );
  const packed = sessions.map((s, i) => {
    if (i < fixedCount) return s;
    const duration = minutes(s.end) - minutes(s.start);
    if (duration <= 0)
      throw new Error(
        "各セッションの終了を開始より後にしてから順序変更・削除してください。",
      );
    const start = cursor;
    cursor += duration;
    if (cursor > 1439)
      throw new Error(
        "詰め直した予定が同日内に収まりません。時刻・持ち時間を調整してください。",
      );
    return { ...s, start: time(start), end: time(cursor) };
  });
  return { ...state, sessions: packed };
}

/** 時刻変更を基点に、前後の持ち時間を保持して隙間なく配置する。 */
export function changeSessionTime(
  state: State,
  id: string,
  field: "start" | "end",
  value: string,
  keepDuration = false,
): State {
  const index = state.sessions.findIndex((s) => s.id === id);
  if (index < 0) return state;
  const minutes = clockMinutes;
  const time = clockTime;
  const original = state.sessions[index];
  const duration = minutes(original.end) - minutes(original.start);
  if (keepDuration && duration <= 0)
    throw new Error(
      "持ち時間が0分のため維持できません。「維持しない」で時間を設定してください。",
    );
  const updated = { ...original, [field]: value };
  if (keepDuration) {
    if (field === "start") updated.end = time(minutes(value) + duration);
    else updated.start = time(minutes(value) - duration);
  }
  if (minutes(updated.end) <= minutes(updated.start))
    throw new Error("終了時刻は開始時刻より後にしてください。");
  const sessions = state.sessions.map((s, i) => (i === index ? updated : s));
  let cursor = minutes(updated.start);
  for (let i = index - 1; i >= 0; i--) {
    const session = state.sessions[i];
    const length = minutes(session.end) - minutes(session.start);
    if (length <= 0)
      throw new Error("前のセッションの持ち時間を正しく入力してください。");
    sessions[i] = {
      ...session,
      start: time(cursor - length),
      end: time(cursor),
    };
    cursor -= length;
  }
  cursor = minutes(updated.end);
  for (let i = index + 1; i < sessions.length; i++) {
    const session = state.sessions[i];
    const length = minutes(session.end) - minutes(session.start);
    if (length <= 0)
      throw new Error("後続セッションの持ち時間を正しく入力してください。");
    sessions[i] = {
      ...session,
      start: time(cursor),
      end: time(cursor + length),
    };
    cursor += length;
  }
  return { ...state, sessions };
}

/** 未開始行の直前へ0分の下書きを追加する。実績のある行は挿入対象にしない。 */
export function insertSessionBefore(state: State, id: string): State {
  const index = state.sessions.findIndex((s) => s.id === id);
  if (
    index < 0 ||
    state.status === "ended" ||
    state.records.some((r) => r.id === id)
  )
    return state;
  const target = state.sessions[index];
  const added = newSession(target.start, target.start);
  return {
    ...state,
    sessions: [
      ...state.sessions.slice(0, index),
      added,
      ...state.sessions.slice(index),
    ],
  };
}

/** 中断は実績を終了せず、再開時に中断時間のみを加算する。 */
export function togglePause(state: State, now: number): State {
  if (state.status !== "running") return state;
  const current = state.records.at(-1);
  if (!current || current.ended !== undefined) return state;
  const updated =
    current.pausedAt === undefined
      ? { ...current, pausedAt: now }
      : {
          ...current,
          pausedAt: undefined,
          pausedMs:
            (current.pausedMs ?? 0) + Math.max(0, now - current.pausedAt),
        };
  return {
    ...state,
    records: state.records.map((r) => (r.id === current.id ? updated : r)),
  };
}

/** 保存時刻は画面の進行状態を変更せず、保存用のコピーに付ける。 */
export function checkpoint(state: State, now: number): State {
  return { ...state, checkpointAt: now };
}
/** 閉じていた間を中断として補正する。手動中断と旧保存形式はそのまま復元する。 */
export function restoreCheckpoint(state: State, now: number): State {
  const { checkpointAt: savedAt, ...rest } = state;
  const current = state.records.at(-1);
  if (
    savedAt === undefined ||
    state.status !== "running" ||
    !current ||
    current.pausedAt !== undefined
  )
    return rest;
  const interruption = Math.max(0, now - Math.max(savedAt, current.started));
  return {
    ...rest,
    records: state.records.map((r) =>
      r.id === current.id
        ? { ...r, pausedMs: (r.pausedMs ?? 0) + interruption }
        : r,
    ),
  };
}

/** 予定を残して実績だけを削除し、先頭から再実行できる状態へ戻す。 */
export function clearResults(state: State): State {
  if (state.status !== "ended") return state;
  const { checkpointAt: _, ...rest } = state;
  return { ...rest, records: [], status: "idle" };
}

/** 末尾追加は従来どおり30分とし、23:59で打ち切った下書きは検証で通知する。 */
export function appendSession(state: State): State {
  if (state.status === "ended") return state;
  const start = state.sessions.at(-1)?.end ?? "10:00";
  const end = clockTime(Math.min(clockMinutes(start) + 30, 1439));
  return { ...state, sessions: [...state.sessions, newSession(start, end)] };
}

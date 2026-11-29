import { useEffect, useRef, useState } from "react";
import { format, metrics, untilStart, type State } from "../model";
import { shouldNotifyTimeUp, type CountdownSnapshot } from "../time-up";

interface Props {
  state: State;
  now: number;
  editing: boolean;
  onStart: (id: string) => void;
  onStep: (finish?: boolean) => void;
  onClear: () => void;
  onPause: () => void;
  onBack: () => void;
}

/** 実績から表示値だけを導出する。予定・実績の更新は親へ通知する。 */
export function Dashboard({
  state,
  now,
  editing,
  onStart,
  onStep,
  onClear,
  onPause,
  onBack,
}: Props) {
  const record = state.records.at(-1);
  const paused = record?.pausedAt !== undefined;
  const currentIndex = record
    ? state.sessions.findIndex((s) => s.id === record.id)
    : -1;
  const current = state.sessions[currentIndex];
  const times =
    current && record ? metrics(current, record, state.date, now) : null;
  const next = state.sessions[currentIndex + 1];
  const waiting =
    state.status === "idle" && next ? untilStart(next, now) : null;
  const sessionKey =
    record && current ? `${record.id}:${record.started}` : null;
  const remaining = times?.remaining ?? null;
  const active = state.status === "running" && !paused;
  const previousCountdown = useRef<CountdownSnapshot | null>(null);
  const [flashSession, setFlashSession] = useState<string | null>(null);
  useEffect(() => {
    const countdown = { sessionKey, remaining, active };
    if (shouldNotifyTimeUp(previousCountdown.current, countdown)) {
      setFlashSession(sessionKey);
    } else if (
      !active ||
      remaining !== 0 ||
      previousCountdown.current?.sessionKey !== sessionKey
    ) {
      setFlashSession(null);
    }
    // 初回表示・再読み込み時の超過や、別セッションへの切り替えでは通知しない。
    previousCountdown.current = countdown;
  }, [sessionKey, remaining, active]);
  const flashing = active && times?.over && flashSession === sessionKey;
  return (
    <section
      className={`dashboard ${times?.over ? "overtime" : ""} ${flashing ? "time-up-flash" : ""}`}
      aria-label="現在のセッション"
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          event.animationName === "session-time-up"
        ) {
          setFlashSession(null);
        }
      }}
    >
      <div className="session-heading">
        <span className="eyebrow">
          {state.status === "ended"
            ? "LAST SESSION"
            : paused
              ? "中断中 / PAUSED"
              : "CURRENT SESSION"}
        </span>
        <span className="session-number">
          {current
            ? `${String(currentIndex + 1).padStart(2, "0")} / ${String(state.sessions.length).padStart(2, "0")}`
            : "—"}
        </span>
      </div>
      <h2>
        {state.status === "ended"
          ? "全セッションが終了しました"
          : (current?.title ?? "セッション開始前")}
      </h2>
      <p className="session-slot">
        {current
          ? `予定 ${current.start} — ${current.end}`
          : "下のセッション情報を押して、最初のセッションからスタート"}
      </p>
      <div className="timer-grid">
        <div className="main-timer">
          <p>
            {waiting !== null
              ? waiting >= 0
                ? "予定開始まで"
                : "開始予定からの経過時間"
              : times?.over
                ? "超過時間"
                : "残り時間"}
          </p>
          <strong>
            {times
              ? format(times.over ? times.overtime : times.remaining)
              : waiting !== null
                ? format(Math.abs(waiting))
                : "— — : — —"}
          </strong>
          {times?.over && (
            <span className="over-label">持ち時間を超過しています</span>
          )}
          <div className="session-progress">
            <div className="progress-label">
              <span>セッションの進捗</span>
              <strong>
                {Math.floor(times?.progress ?? 0)}
                <small>%</small>
              </strong>
            </div>
            <progress
              max="100"
              value={times?.progress ?? 0}
              aria-label="セッションの進捗"
            />
          </div>
        </div>
        <div className="secondary">
          <div>
            <p>経過時間</p>
            <strong>{times ? format(times.elapsed) : "— — : — —"}</strong>
          </div>
          <div
            className={`delay ${times && times.startDelay >= 1000 ? "late" : times && times.startDelay <= -1000 ? "early" : ""}`}
          >
            <p>セッション開始時の全体進捗</p>
            <strong>
              {times
                ? `${Math.abs(times.startDelay) < 1000 ? "" : times.startDelay > 0 ? "+" : "−"}${format(times.startDelay)}`
                : "—"}
            </strong>
            <span>
              {times
                ? Math.abs(times.startDelay) < 1000
                  ? "予定どおり"
                  : times.startDelay > 0
                    ? "遅れ"
                    : "前倒し"
                : "開始後に表示"}
            </span>
          </div>
        </div>
      </div>
      <div className="dashboard-footer">
        {state.status !== "ended" && next ? (
          <button
            className="next-session"
            disabled={editing || paused}
            onClick={() =>
              state.status === "idle" ? onStart(next.id) : onStep()
            }
          >
            <span className="next-details">
              <span className="eyebrow">NEXT SESSION</span>
              <strong>{next.title}</strong>
              <small>
                {next.start} — {next.end}
              </small>
            </span>
            <span className="next-action">
              {state.status === "idle"
                ? "セッションを開始"
                : "次のセッションへ"}{" "}
              <span aria-hidden="true">→</span>
            </span>
          </button>
        ) : (
          <div className="next-summary">
            <span className="eyebrow">NEXT SESSION</span>
            <p>
              {state.status === "ended"
                ? "イベントは終了しました"
                : next
                  ? next.title
                  : "最後のセッションです"}
              {state.status !== "ended" && next && (
                <small>
                  {next.start} — {next.end}
                </small>
              )}
            </p>
            {state.status === "idle" && (
              <span className="hint">予定表にセッションを追加してください</span>
            )}
          </div>
        )}
        {state.status === "running" && !next && (
          <button
            className="end"
            disabled={editing || paused}
            onClick={() => onStep(true)}
          >
            セッションを完了
          </button>
        )}
        {state.status !== "idle" && (
          <div className="dashboard-controls">
            {state.status === "ended" ? (
              <button
                className="end clear-results"
                disabled={editing}
                onClick={onClear}
              >
                実績クリア
              </button>
            ) : (
              <button className="end" disabled={editing} onClick={onPause}>
                {paused ? "再開" : "中断"}
              </button>
            )}
            {(state.status === "ended" || state.records.length > 1) && (
              <button
                className="end previous-session"
                disabled={editing}
                onClick={onBack}
              >
                <span aria-hidden="true">← </span>
                {state.status === "ended"
                  ? "最後のセッションに戻る"
                  : "前セッションへ戻る"}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

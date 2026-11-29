import { memo, useMemo } from "react";
import { elapsedTime, format, type Session, type State } from "../model";
import { TimeInput } from "./TimeInput";

const clockFormatter = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const actualTime = (value: number) => clockFormatter.format(value);
interface Props {
  state: State;
  sessions: Session[];
  editing: boolean;
  onUpdate: (
    id: string,
    field: "title" | "start" | "end",
    value: string,
  ) => void;
  onMove: (index: number, delta: number) => void;
  onDelete: (id: string) => void;
  onInsert: (id: string) => void;
}

/** 予定と実績はIDで関連付ける。実績の探索は行ごとに繰り返さない。 */
export const ScheduleTable = memo(function ScheduleTable({
  state,
  sessions,
  editing,
  onUpdate,
  onMove,
  onDelete,
  onInsert,
}: Props) {
  const recordsById = useMemo(
    () => new Map(state.records.map((r) => [r.id, r])),
    [state.records],
  );
  const record = state.records.at(-1);
  const paused = record?.pausedAt !== undefined;
  const currentIndex = record
    ? state.sessions.findIndex((s) => s.id === record.id)
    : -1;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>開始時間</th>
            <th>終了時間</th>
            <th>セッションタイトル</th>
            <th>状態 / 操作</th>
            <th>経過時間</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s, i) => {
            const r = recordsById.get(s.id);
            const locked = Boolean(r?.ended !== undefined);
            const movable = !r && (state.status === "idle" || i > currentIndex);
            return (
              <tr key={s.id} className={r && !r.ended ? "active-row" : ""}>
                <td className="row-number">{String(i + 1).padStart(2, "0")}</td>
                <td>
                  {editing ? (
                    <TimeInput
                      label={`${i + 1}行目 開始`}
                      value={s.start}
                      onCommit={(value) => onUpdate(s.id, "start", value)}
                    />
                  ) : (
                    s.start
                  )}
                </td>
                <td>
                  {editing ? (
                    <TimeInput
                      label={`${i + 1}行目 終了`}
                      value={s.end}
                      onCommit={(value) => onUpdate(s.id, "end", value)}
                    />
                  ) : (
                    s.end
                  )}
                </td>
                <td>
                  {editing && !locked ? (
                    <input
                      aria-label={`${i + 1}行目 タイトル`}
                      value={s.title}
                      onChange={(e) => onUpdate(s.id, "title", e.target.value)}
                    />
                  ) : (
                    <span className="table-title">{s.title}</span>
                  )}
                </td>
                <td>
                  {editing && !locked ? (
                    <div className="row-actions">
                      <button
                        aria-label={`${i + 1}行目を上へ`}
                        disabled={
                          !movable ||
                          i === 0 ||
                          (state.status !== "idle" && i <= currentIndex + 1)
                        }
                        onClick={() => onMove(i, -1)}
                      >
                        ↑
                      </button>
                      <button
                        aria-label={`${i + 1}行目を下へ`}
                        disabled={!movable || i === sessions.length - 1}
                        onClick={() => onMove(i, 1)}
                      >
                        ↓
                      </button>
                      <button
                        aria-label={`${i + 1}行目を削除`}
                        disabled={!movable}
                        onClick={() => onDelete(s.id)}
                      >
                        削除
                      </button>
                      <button
                        aria-label={`${i + 1}行目の前にセッションを追加`}
                        disabled={!movable}
                        onClick={() => onInsert(s.id)}
                      >
                        セッションを追加
                      </button>
                    </div>
                  ) : r ? (
                    <span
                      className={
                        r.ended !== undefined ? "actual-range" : "running-text"
                      }
                    >
                      {r.ended !== undefined ? (
                        <span
                          aria-label={`完了 実績 ${actualTime(r.started)} から ${actualTime(r.ended)}`}
                        >
                          {actualTime(r.started)} ~ {actualTime(r.ended)}
                        </span>
                      ) : paused && r.id === record?.id ? (
                        "Ⅱ 中断中"
                      ) : (
                        "● 進行中"
                      )}
                    </span>
                  ) : (
                    <span className="muted">
                      {i < currentIndex ? "スキップ" : "未開始"}
                    </span>
                  )}
                </td>
                <td className="elapsed-time">
                  {r?.ended !== undefined
                    ? format(elapsedTime(r, r.ended))
                    : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
});

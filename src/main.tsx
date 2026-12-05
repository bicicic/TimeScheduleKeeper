import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  advance,
  appendSession,
  changeSessionTime,
  clearResults,
  compactSchedule,
  initial,
  insertSessionBefore,
  load,
  returnToPreviousSession,
  startSession,
  togglePause,
  validate,
  type State,
} from "./model";
import "./style.css";
import { loadScheduleUrl, scheduleClipboardData } from "./share";
import { writeScheduleClipboard } from "./clipboard";
import { Dashboard } from "./components/Dashboard";
import { ScheduleTable } from "./components/ScheduleTable";
import { useRuntime } from "./use-runtime";
import { isClockTime } from "./clock";

/** 適用済み予定と下書きを分離し、ユーザー操作の確定を管理する。 */
function App() {
  const [share, setShare] = useState("");
  const [loaded, setLoaded] = useState(() => {
    const saved = load();
    return { ...saved, imported: false, ready: false };
  });
  const [state, setState] = useState(loaded.state);
  const [error, setError] = useState(loaded.error);
  useEffect(() => {
    let active = true;
    void loadScheduleUrl(window.location.search, load).then((result) => {
      if (!active) return;
      setLoaded({ ...result, ready: true });
      setState(result.state);
      setError(result.error);
    });
    return () => {
      active = false;
    };
  }, []);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [pendingTime, setPendingTime] = useState<{
    id: string;
    field: "start" | "end";
    value: string;
  } | null>(null);
  useEffect(() => {
    if (pendingTime) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [pendingTime]);
  const [draft, setDraft] = useState<State | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const { now, setNow, viewport } = useRuntime(
    state,
    loaded.imported,
    setError,
    loaded.ready,
  );
  const editing = draft !== null;
  const table = draft ?? state;
  const validationErrors = useMemo(() => validate(table), [table]);
  const displayedErrors = useMemo(
    () => [...new Set([...errors, ...validationErrors])],
    [errors, validationErrors],
  );
  const update = useCallback(
    (id: string, field: "title" | "start" | "end", value: string) => {
      if (!draft) return;
      if (field === "title") {
        setDraft({
          ...draft,
          sessions: draft.sessions.map((s) =>
            s.id === id ? { ...s, title: value } : s,
          ),
        });
        setErrors([]);
        return;
      }
      if (!isClockTime(value)) {
        setErrors([
          "時刻は0930または09:30の形式で、00:00〜23:59を入力してください。",
        ]);
        return;
      }
      setPendingTime({ id, field, value });
    },
    [draft],
  );
  // ダイアログで選択されるまでは、適用済み予定も下書きも時刻を変更しない。
  const resolveTime = (keepDuration: boolean) => {
    if (!draft || !pendingTime) return;
    try {
      setDraft(
        changeSessionTime(
          draft,
          pendingTime.id,
          pendingTime.field,
          pendingTime.value,
          keepDuration,
        ),
      );
      setErrors([]);
    } catch (error) {
      setErrors([
        error instanceof Error ? error.message : "予定を変更できませんでした。",
      ]);
    }
    setPendingTime(null);
  };
  const edit = () => {
    setDraft(structuredClone(state));
    setErrors([]);
  };
  // 不正な下書きは保存せず、現在のタイマーをそのまま継続する。
  const apply = () => {
    if (!draft) return;
    const found = validate(draft);
    setErrors(found);
    if (!found.length) {
      setState(draft);
      setDraft(null);
    }
  };
  const rearrange = useCallback(
    (sessions: State["sessions"]) => {
      if (!draft) return;
      try {
        setDraft(compactSchedule(draft, sessions));
        setErrors([]);
      } catch (error) {
        setErrors([
          error instanceof Error
            ? error.message
            : "予定を変更できませんでした。",
        ]);
      }
    },
    [draft],
  );
  const move = useCallback(
    (index: number, delta: number) => {
      if (!draft) return;
      const sessions = [...draft.sessions];
      [sessions[index], sessions[index + delta]] = [
        sessions[index + delta],
        sessions[index],
      ];
      rearrange(sessions);
    },
    [draft, rearrange],
  );
  const deleteSession = useCallback(
    (id: string) => rearrange(table.sessions.filter((s) => s.id !== id)),
    [table.sessions, rearrange],
  );
  const insertBefore = useCallback((id: string) => {
    setDraft((d) => d && insertSessionBefore(d, id));
    setErrors([]);
  }, []);
  const run = (id: string) => {
    const found = validate(state);
    setErrors(found);
    if (!found.length) {
      const at = Date.now();
      setNow(at);
      setState((s) => startSession(s, id, at));
    }
  };
  const step = (finish = false) => {
    const at = Date.now();
    setNow(at);
    setState((s) => advance(s, at, finish));
  };
  const copySchedule = async () => {
    try {
      const data = await scheduleClipboardData(window.location.href, table);
      try {
        await writeScheduleClipboard(data);
        setShare("予定表のURLをコピーしました。");
      } catch {
        setShare(
          "コピーできませんでした。ブラウザーのクリップボード権限を確認し、再度お試しください。",
        );
      }
    } catch (error) {
      setShare(
        error instanceof Error ? error.message : "URLを作成できませんでした。",
      );
    }
  };
  return (
    <main
      style={
        {
          "--display-width": `${viewport.width}px`,
          "--display-height": `${viewport.height}px`,
        } as React.CSSProperties
      }
    >
      <dialog
        ref={dialogRef}
        className="time-dialog"
        aria-labelledby="time-dialog-title"
        onCancel={() => setPendingTime(null)}
      >
        <h2 id="time-dialog-title">このセッションの持ち時間を維持しますか？</h2>
        <p>
          {draft?.sessions.find((s) => s.id === pendingTime?.id)?.title ||
            "新しいセッション"}
          ：{pendingTime?.field === "start" ? "開始" : "終了"}を{" "}
          {pendingTime?.value} に変更
        </p>
        <p>
          維持する：開始・終了を一緒に移動します。
          <br />
          維持しない：{pendingTime?.field === "start" ? "終了時間" : "開始時間"}
          を固定し、持ち時間を変更します。
        </p>
        <div className="actions">
          <button onClick={() => setPendingTime(null)}>キャンセル</button>
          <button className="primary" onClick={() => resolveTime(true)}>
            維持する
          </button>
          <button onClick={() => resolveTime(false)}>維持しない</button>
        </div>
      </dialog>
      {error && (
        <div className="notice" role="alert">
          {error}
        </div>
      )}
      <Dashboard
        state={state}
        now={now}
        editing={editing}
        onStart={run}
        onStep={step}
        onBack={() => {
          const at = Date.now();
          setNow(at);
          setState((s) => returnToPreviousSession(s, at));
        }}
        onPause={() => {
          const at = Date.now();
          setNow(at);
          setState((s) => togglePause(s, at));
        }}
        onClear={() => {
          setState((s) => clearResults(s));
          setDraft(null);
          setErrors([]);
          setShare("");
          setNow(Date.now());
        }}
      />

      <section className="schedule">
        <div className="section-heading">
          <div>
            <p className="eyebrow">RUN OF SHOW</p>
            <h2>タイムスケジュール</h2>
          </div>
          <div className="actions">
            <button onClick={copySchedule}>予定表URLをコピー</button>
            {editing ? (
              <>
                <button
                  onClick={() => {
                    setDraft(null);
                    setErrors([]);
                  }}
                >
                  キャンセル
                </button>
                <button className="primary" onClick={apply}>
                  変更を適用
                </button>
              </>
            ) : (
              <button onClick={edit}>予定を編集</button>
            )}
          </div>
        </div>
        {share && (
          <div className="share-panel">
            <p role="status">{share}</p>
          </div>
        )}
        {editing && (
          <>
            <div className="event-name-field">
              <label htmlFor="event-name">イベント名（任意）</label>
              <input
                id="event-name"
                type="text"
                value={draft.name}
                onChange={(event) => {
                  const name = event.target.value;
                  setDraft((current) => current && { ...current, name });
                }}
              />
            </div>
            <p className="edit-note">
              {state.status === "running"
                ? "タイマーは継続中です。現在の開始実績を保って変更を適用します。切り替え・前へ戻る・中断・再開・完了は編集を完了してから操作してください。"
                : "タイトルと予定時刻を入力し、変更を適用してください。"}
            </p>
          </>
        )}
        {displayedErrors.length > 0 && (
          <div className="notice" role="alert">
            {displayedErrors.map((e, i) => (
              <div key={i}>{e}</div>
            ))}
          </div>
        )}
        <ScheduleTable
          state={state}
          sessions={table.sessions}
          editing={editing}
          onUpdate={update}
          onMove={move}
          onDelete={deleteSession}
          onInsert={insertBefore}
        />

        {editing && (
          <button
            className="add"
            disabled={state.status === "ended"}
            onClick={() => {
              setErrors([]);
              setDraft((d) => d && appendSession(d));
            }}
          >
            ＋ セッションを追加
          </button>
        )}
      </section>
      <footer>
        <span>予定と進行状況は、このブラウザーに自動保存されます。</span>
        <button
          className="reset"
          disabled={editing}
          onClick={() => {
            if (confirm("予定と進行状況をすべて初期化しますか？")) {
              setState(initial());
              setErrors([]);
              setShare("");
            }
          }}
        >
          全データを初期化
        </button>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

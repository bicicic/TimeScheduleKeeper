import { useEffect, useState } from "react";
import { checkpoint, KEY, type State } from "./model";

/** 現在時刻・可視領域・定期保存を管理し、アンマウント時に購読を解放する。 */
export function useRuntime(
  state: State,
  imported: boolean,
  onError: (message: string) => void,
  ready = true,
) {
  const [now, setNow] = useState(Date.now());
  // Chromeの端数ピクセルと可視領域の差で、下部ボタンがはみ出ないようにする。
  const [viewport, setViewport] = useState(() => ({
    width: window.visualViewport?.width ?? document.documentElement.clientWidth,
    height: Math.floor(
      Math.min(
        window.visualViewport?.height ?? window.innerHeight,
        document.documentElement.clientHeight,
      ),
    ),
  }));
  useEffect(() => {
    const updateViewport = () =>
      setViewport({
        width: Math.min(
          window.visualViewport?.width ?? window.innerWidth,
          document.documentElement.clientWidth,
        ),
        height: Math.floor(
          Math.min(
            window.visualViewport?.height ?? window.innerHeight,
            document.documentElement.clientHeight,
          ),
        ),
      });
    updateViewport();
    window.addEventListener("resize", updateViewport);
    window.visualViewport?.addEventListener("resize", updateViewport);
    return () => {
      window.removeEventListener("resize", updateViewport);
      window.visualViewport?.removeEventListener("resize", updateViewport);
    };
  }, [ready]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!ready) return;
    // 状態変更・定期保存・ページ離脱で同じ保存処理を使う。
    const save = () => {
      try {
        localStorage.setItem(
          KEY,
          JSON.stringify(checkpoint(state, Date.now())),
        );
        // 保存に成功してからクエリーを消し、再表示での実績上書きを防ぐ。
        if (
          imported &&
          new URLSearchParams(window.location.search).has("schedule")
        ) {
          const url = new URL(window.location.href);
          url.searchParams.delete("schedule");
          window.history.replaceState(null, "", url);
        }
      } catch {
        onError(
          "ブラウザーに保存できません。再読み込みすると変更が失われる可能性があります。",
        );
      }
    };
    save();
    const timer = setInterval(save, 60000);
    window.addEventListener("pagehide", save);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [state, imported, onError, ready]);
  return { now, setNow, viewport };
}

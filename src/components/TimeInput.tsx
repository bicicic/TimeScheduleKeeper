import { useEffect, useRef, useState } from "react";
import { normalizeTimeInput } from "../time-input";

/** IME入力とEnter／フォーカス移動を扱い、同じ変更を二重確定しない。 */
export function TimeInput({
  value,
  label,
  onCommit,
}: {
  value: string;
  label: string;
  onCommit: (value: string) => void;
}) {
  const [input, setInput] = useState(value);
  // keyCode=229だけではIME確定後も弾くため、変換イベントで状態を追跡する。
  const composing = useRef(false);
  const skipBlur = useRef(false);
  useEffect(() => setInput(value), [value]);
  const commit = (element: HTMLInputElement) => {
    const entered = element.value;
    const normalized = normalizeTimeInput(entered);
    if (normalized !== value) onCommit(normalized ?? entered);
    setInput(value);
  };
  return (
    <input
      type="text"
      className="time-field"
      aria-label={label}
      inputMode="numeric"
      placeholder="09:30"
      value={input}
      onChange={(e) => setInput(e.target.value)}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={(e) => {
        composing.current = false;
        setInput(e.currentTarget.value);
      }}
      onBlur={(e) => {
        if (skipBlur.current) {
          skipBlur.current = false;
          return;
        }
        composing.current = false;
        commit(e.currentTarget);
      }}
      onKeyDown={(e) => {
        if (composing.current) return;
        if (
          e.key === "Enter" ||
          e.code === "Enter" ||
          e.code === "NumpadEnter"
        ) {
          e.preventDefault();
          // blurでも確定処理が呼ばれるため、Enterによる二重通知を抑止する。
          skipBlur.current = true;
          commit(e.currentTarget);
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          skipBlur.current = true;
          setInput(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

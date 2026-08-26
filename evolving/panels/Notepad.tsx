import { useEffect, useState } from "react";

const KEY = "evolving.notepad";

export default function Notepad() {
  const [text, setText] = useState("");

  useEffect(() => {
    try {
      setText(localStorage.getItem(KEY) ?? "");
    } catch {
      // localStorage が使えない環境では黙ってメモリだけで動く
    }
  }, []);

  const update = (value: string) => {
    setText(value);
    try {
      localStorage.setItem(KEY, value);
    } catch {
      // 保存できなくても入力自体は続けられる
    }
  };

  return (
    <div className="stack">
      <textarea
        className="input"
        style={{ minHeight: 120, resize: "vertical" }}
        value={text}
        onChange={(e) => update(e.target.value)}
        placeholder="思いついたことをここに"
        aria-label="メモ"
      />
      <p className="muted">{text.length} 文字 / このブラウザにだけ保存されます</p>
    </div>
  );
}

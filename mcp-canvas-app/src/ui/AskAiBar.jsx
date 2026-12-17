import { useEffect, useRef, useState } from "react";

/**
 * 问 AI 浮条：只带当前选中的一张卡作为指针，问题由人写。
 * 回车发送，Esc 收起；回答由调用方落成右侧草稿卡。
 */
export function AskAiBar({ nodeTitle, busy, onAsk, onClose }) {
  const [question, setQuestion] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function submit() {
    if (busy) return;
    const text = question.trim();
    if (!text) return;
    onAsk(text);
  }

  return (
    <div className="ask-bar" role="dialog" aria-label="问 AI">
      <span className="ask-bar-title" title={nodeTitle}>问 AI · {nodeTitle}</span>
      <input
        ref={inputRef}
        className="param-input ask-bar-input"
        value={question}
        placeholder="就这张卡问一句，回车发送"
        aria-label="要问 AI 的问题"
        spellCheck={false}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <button type="button" className="text-btn primary" disabled={busy} onClick={submit}>
        {busy ? "等回答…" : "发送"}
      </button>
      <button type="button" className="text-btn" title="收起（Esc）" onClick={onClose}>×</button>
    </div>
  );
}

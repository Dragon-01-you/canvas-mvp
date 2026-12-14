import { memo, useEffect, useRef, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { SIDES, titleOf, bodyLinesOf } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";
import { ProposalOverlay } from "./ProposalOverlay.jsx";

const POS = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

/** 极简行内标记：**加粗**、`- ` 项目符号、其余按段落。 */
function BodyText({ lines }) {
  return (
    <>
      {lines.map((line, index) => {
        const bullet = /^\s*[-*]\s+/.test(line);
        const text = bullet ? line.replace(/^\s*[-*]\s+/, "") : line;
        const parts = text.split(/(\*\*[^*]+\*\*)/g).filter((part) => part !== "");
        const content = parts.map((part, i) => (
          part.startsWith("**") && part.endsWith("**")
            ? <strong key={i}>{part.slice(2, -2)}</strong>
            : <span key={i}>{part}</span>
        ));
        return (
          <p key={index} className={bullet ? "bullet" : undefined}>
            {content}
          </p>
        );
      })}
    </>
  );
}

const FLAG_OF = {
  anchor: "锚点",
  decision: "待定",
  spine: "主干",
  fact: "事实",
  evidence: "证据",
  draft: "草稿",
};

function LockIcon({ locked }) {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <rect x="3.4" y="7" width="9.2" height="6.2" rx="1.1" />
      {locked ? <path d="M5.8 7V5.2a2.2 2.2 0 0 1 4.4 0V7" /> : <path d="M5.8 7V5.2a2.2 2.2 0 0 1 4.2-0.9" />}
    </svg>
  );
}

export const CardNode = memo(function CardNode({ id, data, selected }) {
  const api = useCanvasApi();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.text || "");
  const composing = useRef(false);
  const areaRef = useRef(null);

  useEffect(() => {
    if (!editing) setDraft(data.text || "");
  }, [data.text, editing]);

  useEffect(() => {
    if (!editing) return;
    const area = areaRef.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }, [editing]);

  const startEdit = () => {
    if (data.locked) {
      api.notify("这张卡已锁定：先点右上小锁解锁，再改字");
      return;
    }
    setDraft(data.text || "");
    setEditing(true);
  };

  const commit = () => {
    if (!editing) return;
    setEditing(false);
    const next = draft.replace(/\s+$/, "");
    if (next !== (data.text || "")) api.updateText(id, next);
  };

  const cancel = () => {
    setDraft(data.text || "");
    setEditing(false);
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // 中文输入法合成中按回车只是选词，绝不提前提交。
      if (composing.current || event.nativeEvent.isComposing) return;
      event.preventDefault();
      commit();
    }
  };

  const role = data.role || "card";
  const title = titleOf(data.text) || "空白卡";
  const body = bodyLinesOf(data.text);
  const flag = FLAG_OF[role] || (data.frontierStatus === "frontier" ? "待定" : "");

  return (
    <div className="card-shell">
      <div
        className={`card-node is-${role}${data.locked ? " is-locked" : ""}`}
        data-frontier={data.frontierStatus || undefined}
        data-stale={data.stale ? "true" : undefined}
        onDoubleClick={(event) => {
          event.stopPropagation();
          startEdit();
        }}
      >
        {data.locked ? (
          <span className="card-locked-mark" title="已锁定：AI 物理改不了" aria-hidden="true">
            <LockIcon locked />
          </span>
        ) : null}
        {SIDES.map((side) => (
          <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={POS[side]} isConnectable />
        ))}
        {SIDES.map((side) => (
          <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={POS[side]} isConnectable />
        ))}

        <div className="card-head">
          <div className="card-title">
            {editing
              ? (draft.split("\n").find((line) => line.trim()) || "空白卡").replace(/^#+\s*/, "")
              : title}
          </div>
          {flag && !data.recommended ? <span className="card-flag quiet">{flag}</span> : null}
          {data.recommended ? <span className="card-flag">推荐</span> : null}
          <button            type="button"
            className="card-lock nodrag"
            data-locked={data.locked ? "true" : undefined}
            title={data.locked ? "已锁定：AI 物理改不了，点一下解锁" : "点一下锁定：AI 物理改不了"}
            aria-label="锁定开关"
            onClick={(event) => {
              event.stopPropagation();
              api.toggleLock(id);
            }}
          >
            <LockIcon locked={data.locked} />
          </button>
        </div>

        {editing ? (
          <textarea
            ref={areaRef}
            className="card-editor nodrag nopan nowheel"
            value={draft}
            spellCheck={false}
            placeholder="一句话结论先写在第一行，细节往下排。"
            onChange={(event) => setDraft(event.target.value)}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            onBlur={commit}
            onKeyDown={onKeyDown}
            onDoubleClick={(event) => event.stopPropagation()}
          />
        ) : (
          <div className="card-body">
            {body.length ? <BodyText lines={body} /> : <p style={{ opacity: 0.6 }}>双击写点什么。</p>}
          </div>
        )}

        {data.stale ? <span className="card-tag">上游变过</span> : null}
        {selected && !data.stale ? <span className="card-tag">选中</span> : null}
      </div>

      <ProposalOverlay proposal={data.proposal} text={data.text} />
    </div>
  );
});

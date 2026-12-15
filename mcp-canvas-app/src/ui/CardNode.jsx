import { memo, useEffect, useRef, useState } from "react";
import { Handle, NodeResizer, NodeToolbar, Position } from "@xyflow/react";
import {
  CARD_TINTS,
  SIDES,
  bodyLinesOf,
  cardFlagOf,
  firstSummaryLineOf,
  isLongFormText,
  tintKeyOf,
  titleOf,
} from "./canvas-model.js";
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

function LockIcon({ locked }) {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
      <rect x="3.4" y="7" width="9.2" height="6.2" rx="1.1" />
      {locked ? <path d="M5.8 7V5.2a2.2 2.2 0 0 1 4.4 0V7" /> : <path d="M5.8 7V5.2a2.2 2.2 0 0 1 4.2-0.9" />}
    </svg>
  );
}

/**
 * 克制色点小条：无色 + 5 档低饱和纸色，点一下写官方 color 字段。
 * 单卡浮条与多选批量条共用同一条，行为一致。
 */
export function ColorDots({ current, onPick }) {
  return (
    <span className="color-strip nodrag nopan" role="group" aria-label="卡面颜色">
      {CARD_TINTS.map((tint) => (
        <button
          key={tint.key}
          type="button"
          className="color-dot"
          data-tint={tint.key}
          data-on={tint.key === current ? "true" : undefined}
          title={tint.label}
          aria-label={tint.label}
          onClick={(event) => {
            event.stopPropagation();
            onPick(tint.value);
          }}
        />
      ))}
    </span>
  );
}

export const CardNode = memo(function CardNode({ id, data, selected }) {
  const api = useCanvasApi();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.text || "");
  const [colorOpen, setColorOpen] = useState(false);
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

  // 选中一撤，色点小条跟着收起：浮条只服务当前这张卡。
  useEffect(() => {
    if (!selected) setColorOpen(false);
  }, [selected]);

  const startEdit = () => {
    if (data.locked) {
      api.notify("这张卡已锁定：选中后在卡外上方浮条或右键解锁，再改字");
      return;
    }
    // 长文不在巴掌大的卡里挤：双击直接进居中纸面，卡面留在原处当索引。
    if (isLongFormText(data.text)) {
      api.openSheet(id);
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
  // 近景读整行标题，远景读 26 字兜底标题：两档都绝不落成空白方块。
  const title = titleOf(data.text, 0) || "空白卡";
  const farTitle = titleOf(data.text) || "空白卡";
  const summary = firstSummaryLineOf(data.text);
  const body = bodyLinesOf(data.text);
  const frontier = data.frontierStatus === "frontier";
  const blocked = data.frontierStatus === "blocked";
  const flag = cardFlagOf(role, data.frontierStatus);
  const depTitles = Array.isArray(data.dependsOnTitles) ? data.dependsOnTitles : [];
  const depCount = Array.isArray(data.dependsOn) ? data.dependsOn.length : 0;
  const tint = tintKeyOf(data.color);
  const charCount = Array.from(String(data.text || "").replace(/\s+/g, "")).length;
  const editingTitle = (draft.split("\n").find((line) => line.trim()) || "空白卡").replace(/^#+\s*/, "");

  return (
    <div className="card-shell">
      {/* 四角四边微手柄：只有单卡选中、非编辑、未锁定时才露出来，静息画面一根线都不多。 */}
      <NodeResizer
        isVisible={Boolean(selected && !editing && data.singleSelected && !data.locked)}
        minWidth={240}
        minHeight={120}
        maxWidth={760}
        maxHeight={960}
        lineClassName="card-resize-line"
        handleClassName="card-resize-handle"
        onResizeEnd={(_, params) => api.resizeNode(id, params)}
      />
      <div
        className={`card-node is-${role}`}
        data-frontier={data.frontierStatus || undefined}
        data-stale={data.stale ? "true" : undefined}
        data-height-locked={data.heightLocked ? "true" : undefined}
        data-tint={tint === "none" ? undefined : tint}
        onDoubleClick={(event) => {
          event.stopPropagation();
          startEdit();
        }}
      >
        {SIDES.map((side) => (
          <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={POS[side]} isConnectable />
        ))}
        {SIDES.map((side) => (
          <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={POS[side]} isConnectable />
        ))}

        <div className="card-head">
          <div className="card-title">{editing ? editingTitle : title}</div>
          <div className="card-title-far">{farTitle}</div>
          <span className="card-dot" data-role={role} aria-hidden="true" />
          {flag ? <span className="card-flag quiet">{flag}</span> : null}
          {data.locked ? (
            <span className="card-lock-mark" title="已锁定：AI 物理改不了这张卡" aria-hidden="true">
              <LockIcon locked />
            </span>
          ) : null}
        </div>

        {summary ? <p className="card-summary">{summary}</p> : null}

        {blocked ? (
          <p className="card-dep">
            {depTitles.length
              ? `等这几张先拍板：${depTitles.map((title) => `「${title}」`).join("、")}`
              : `等 ${depCount || 1} 张前置卡先拍板`}
          </p>
        ) : null}

        {editing ? (
          <textarea
            ref={areaRef}
            className="card-editor nodrag nopan nowheel"
            value={draft}
            spellCheck={false}
            placeholder="写点什么。"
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

        {data.stale ? (
          <button
            type="button"
            className="stale-chip nodrag"
            title="上游这张卡改过：看一眼再确认，角标才会消"
            onClick={(event) => {
              event.stopPropagation();
              api.confirmStale(id);
            }}
          >
            上游有新改动 · 点击确认
          </button>
        ) : null}

        {frontier ? (
          <div className="frontier-bar nodrag">
            <div className="frontier-line">
              <span className="frontier-state">待拍板</span>
              {data.cost ? <span className="frontier-cost">代价：{data.cost}</span> : null}
            </div>
            <div className="frontier-acts">
              <button
                type="button"
                className="text-btn"
                title="拍板后这张卡加锁，前置已满足的受阻卡自动升为待定"
                onClick={(event) => {
                  event.stopPropagation();
                  api.decideFrontier(id);
                }}
              >
                拍板
              </button>
              <button
                type="button"
                className="text-btn"
                title="先不按这条走：否决并半折收进左下抽屉，id 一个不删"
                onClick={(event) => {
                  event.stopPropagation();
                  api.rejectBranch(id);
                }}
              >
                折起
              </button>
            </div>
          </div>
        ) : null}

        <span className="card-tag" aria-hidden="true">{charCount} 字</span>
      </div>

      <ProposalOverlay proposal={data.proposal} text={data.text} />

      <NodeToolbar
        isVisible={Boolean(selected && !editing && data.singleSelected)}
        position={Position.Top}
        offset={12}
        className="card-toolbar nodrag nopan"
      >
        <button
          type="button"
          className="tool-btn"
          title="给卡面换一层极淡的纸色"
          aria-expanded={colorOpen}
          onClick={(event) => {
            event.stopPropagation();
            setColorOpen((open) => !open);
          }}
        >
          改色
        </button>
        <button
          type="button"
          className="tool-btn"
          title={data.locked ? "已锁定：点一下解锁，AI 才可提案改它" : "点一下锁定：AI 物理改不了这张卡"}
          onClick={(event) => {
            event.stopPropagation();
            api.toggleLock(id);
          }}
        >
          {data.locked ? "解锁" : "锁定"}
        </button>
        <button
          type="button"
          className="tool-btn"
          title="放到居中的大纸面上读与改；Esc 或点纸面外合上，视野一分不动"
          onClick={(event) => {
            event.stopPropagation();
            api.openSheet(id);
          }}
        >
          展开纸面
        </button>
        <button
          type="button"
          className="tool-btn"
          title="只把这条卡与它的上游链路带进 AI 上下文"
          onClick={(event) => {
            event.stopPropagation();
            api.startSpotlight(id);
          }}
        >
          上游问 AI
        </button>
        <button
          type="button"
          className="tool-btn"
          title={frontier
            ? "拍板后这张卡加锁，前置已满足的受阻卡自动升为待定"
            : "半折收进左下抽屉：只收不删，id 还在"}
          onClick={(event) => {
            event.stopPropagation();
            if (frontier) api.decideFrontier(id);
            else api.foldNode(id);
          }}
        >
          {frontier ? "拍板" : "折起"}
        </button>
        <button
          type="button"
          className="tool-btn danger"
          disabled={data.locked}
          title={data.locked ? "已锁定，先解锁再删" : "删掉这张卡"}
          onClick={(event) => {
            event.stopPropagation();
            api.deleteNode(id);
          }}
        >
          删除
        </button>
        {colorOpen ? (
          <ColorDots
            current={tint}
            onPick={(value) => {
              setColorOpen(false);
              api.setNodeColor(id, value);
            }}
          />
        ) : null}
      </NodeToolbar>
    </div>
  );
});

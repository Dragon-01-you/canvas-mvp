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
  // 标题与正文分开写：标题走单行输入，正文走整段输入，两者互不覆盖。
  const [editor, setEditor] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [bodyDraft, setBodyDraft] = useState("");
  const [colorOpen, setColorOpen] = useState(false);
  const composing = useRef(false);
  const autoFocused = useRef(false);
  const titleRef = useRef(null);
  const areaRef = useRef(null);

  // 空白双击新建的卡：挂载后立刻聚焦标题输入框，可直接中文打字，视野不动。
  useEffect(() => {
    if (autoFocused.current || data.autoFocus !== "title") return;
    autoFocused.current = true;
    setTitleDraft("");
    setEditor("title");
  }, [data.autoFocus]);

  const ownTitle = String(data.title || "").replace(/\s+/g, " ").trim();
  const rawText = String(data.text || "");
  // 空白卡：既没有独立标题，正文也一个字没有 —— 第一下双击先去写标题。
  const blank = !ownTitle && !rawText.trim();

  useEffect(() => {
    if (!editor) return;
    const field = editor === "title" ? titleRef.current : areaRef.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [editor]);

  // 选中一撤，色点小条跟着收起：浮条只服务当前这张卡。
  useEffect(() => {
    if (!selected) setColorOpen(false);
  }, [selected]);

  /** 老卡的首行原本被当标题念：正文编辑器里不再重复它，标题一个字不动。 */
  const legacyBodyOf = (text) => {
    const lines = String(text || "").split("\n");
    const idx = lines.findIndex((line) => line.trim());
    if (idx < 0) return "";
    return lines.slice(idx + 1).join("\n").replace(/^\n+/, "");
  };

  const startTitleEdit = () => {
    if (data.locked) {
      api.notify("这张卡已锁定：选中后在卡外上方浮条或右键解锁，再改标题");
      return;
    }
    setTitleDraft(ownTitle || titleOf(data.text, 0));
    setEditor("title");
  };

  const startBodyEdit = () => {
    if (data.locked) {
      api.notify("这张卡已锁定：选中后在卡外上方浮条或右键解锁，再改字");
      return;
    }
    setBodyDraft(ownTitle ? rawText : legacyBodyOf(rawText));
    setEditor("body");
  };

  const startEdit = () => {
    // 空白卡先写标题；长文仍进居中纸面；其余原地写正文。
    if (blank) {
      startTitleEdit();
      return;
    }
    if (isLongFormText(rawText)) {
      api.openSheet(id);
      return;
    }
    startBodyEdit();
  };

  const commitTitle = () => {
    if (editor !== "title") return;
    setEditor("");
    const next = titleDraft.replace(/\s+/g, " ").trim();
    if (next === ownTitle) return;
    // 老卡标题本来就取正文首行：值没动就不必落盘，也不必动正文。
    if (!ownTitle && next === titleOf(data.text, 0)) return;
    api.updateTitle(id, next);
  };

  const commitBody = () => {
    if (editor !== "body") return;
    setEditor("");
    const next = bodyDraft.replace(/\s+$/, "");
    if (ownTitle) {
      if (next !== rawText.replace(/\s+$/, "")) api.updateText(id, next);
      return;
    }
    // 老卡：首行仍是标题，正文只换首行之后的段落。
    const lines = rawText.split("\n");
    const idx = lines.findIndex((line) => line.trim());
    const head = idx < 0 ? [] : lines.slice(0, idx + 1);
    const merged = [...head, next].join("\n").replace(/\s+$/, "");
    if (merged !== rawText) api.updateText(id, merged);
  };

  const cancel = () => {
    // 合成中被 Esc 打断时，合成标记可能收不到 end：一并复位，免得之后回车一直不提交。
    composing.current = false;
    setEditor("");
  };

  const onKeyDown = (event, commit) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey || editor === "title")) {
      // 中文输入法合成中按回车只是选词，绝不提前提交。
      if (composing.current || event.nativeEvent.isComposing) return;
      event.preventDefault();
      commit();
    }
  };

  const role = data.role || "card";
  // 近景读整行标题，远景读 26 字兜底标题：两档都绝不落成空白方块。
  const title = ownTitle || titleOf(data.text, 0) || "空白卡";
  const farTitle = ownTitle || titleOf(data.text) || "空白卡";
  const summary = firstSummaryLineOf(data.text, !ownTitle);
  const body = bodyLinesOf(data.text, !ownTitle);
  const frontier = data.frontierStatus === "frontier";
  const blocked = data.frontierStatus === "blocked";
  const flag = cardFlagOf(role, data.frontierStatus);
  const depTitles = Array.isArray(data.dependsOnTitles) ? data.dependsOnTitles : [];
  const depCount = Array.isArray(data.dependsOn) ? data.dependsOn.length : 0;
  const tint = tintKeyOf(data.color);
  const charCount = Array.from(String(data.text || "").replace(/\s+/g, "")).length;

  return (
    <div className="card-shell">
      {/* 四角四边微手柄：只有单卡选中、非编辑、未锁定时才露出来，静息画面一根线都不多。 */}
      <NodeResizer
        isVisible={Boolean(selected && !editor && data.singleSelected && !data.locked)}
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
          {editor === "title" ? (
            <input
              ref={titleRef}
              className="card-title-input nodrag nopan"
              value={titleDraft}
              maxLength={80}
              spellCheck={false}
              placeholder="写个标题"
              aria-label="卡片标题"
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={(event) => onKeyDown(event, commitTitle)}
              onDoubleClick={(event) => event.stopPropagation()}
            />
          ) : (
            <div
              className="card-title"
              title="双击改标题"
              onDoubleClick={(event) => {
                event.stopPropagation();
                startTitleEdit();
              }}
            >
              {title}
            </div>
          )}
          <div className="card-title-far">{farTitle}</div>
          <span className="card-dot" data-role={role} aria-hidden="true" />
          {role === "problem" ? (
            <span
              className="card-problem-badge"
              title="问题卡是画布锚点：受保护，不可误进普通文件夹"
            >
              问题锚点
            </span>
          ) : null}
          {flag ? <span className="card-flag quiet">{flag}</span> : null}
          {data.locked ? (
            <span className="card-lock-mark" title="已锁定：AI 物理改不了这张卡" aria-hidden="true">
              <LockIcon locked />
            </span>
          ) : null}
        </div>

        {role === "problem" ? (
          <p className="card-problem-note" title="问题卡是画布锚点：受保护，不可误进普通文件夹">
            锚点保护 · 不可误进普通文件夹
          </p>
        ) : null}

        {summary ? <p className="card-summary">{summary}</p> : null}

        {blocked ? (
          <p className="card-dep">
            {depTitles.length
              ? `等这几张先拍板：${depTitles.map((title) => `「${title}」`).join("、")}`
              : `等 ${depCount || 1} 张前置卡先拍板`}
          </p>
        ) : null}

        {editor === "body" ? (
          <textarea
            ref={areaRef}
            className="card-editor nodrag nopan nowheel"
            value={bodyDraft}
            spellCheck={false}
            placeholder="写点什么。"
            onChange={(event) => setBodyDraft(event.target.value)}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            onBlur={commitBody}
            onKeyDown={(event) => onKeyDown(event, commitBody)}
            onDoubleClick={(event) => event.stopPropagation()}
          />
        ) : (
          <div className="card-body">
            {body.length ? <BodyText lines={body} /> : <p style={{ opacity: 0.6 }}>双击写点什么。</p>}
          </div>
        )}

        {/* 卡面只留纯被动状态提示，不放小按钮：确认 / 拍板 / 否决统一走选中后的卡外浮条。 */}
        {data.stale ? (
          <span className="card-stale-note nodrag" title="上游这张卡改过：选中后在卡外浮条点「确认上游」">
            上游有新改动
          </span>
        ) : null}

        {frontier ? (
          <div className="frontier-bar nodrag">
            <div className="frontier-line">
              <span className="frontier-state">待拍板</span>
              {data.cost ? <span className="frontier-cost">代价：{data.cost}</span> : null}
            </div>
            <span className="frontier-tip">选中后在卡外浮条拍板 / 否决</span>
          </div>
        ) : null}

        <span className="card-tag" aria-hidden="true">{charCount} 字</span>
      </div>

      <ProposalOverlay proposal={data.proposal} text={data.text} />

      <NodeToolbar
        isVisible={Boolean(selected && !editor && data.singleSelected)}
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
          title="在右侧滑入读写栏里读与改；Esc 或点合上回到原位，视野一分不动"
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
        {data.stale ? (
          <button
            type="button"
            className="tool-btn"
            title="上游这张卡改过：看一眼再确认，角标才会消"
            onClick={(event) => {
              event.stopPropagation();
              api.confirmStale(id);
            }}
          >
            确认上游
          </button>
        ) : null}
        {frontier ? (
          <>
            <button
              type="button"
              className="tool-btn"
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
              className="tool-btn"
              title="先不按这条走：标为已否决，卡留在原处，id 一个不删"
              onClick={(event) => {
                event.stopPropagation();
                api.rejectBranch(id);
              }}
            >
              否决
            </button>
          </>
        ) : null}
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

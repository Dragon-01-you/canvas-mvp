import { memo } from "react";
import { Handle, Position } from "@xyflow/react";
import { SIDES } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";

const POS = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

/** 衬底最多三张：再多只是重复的边角，反而看不清是一个文件夹。 */
const BACKINGS = [1, 2, 3];

/**
 * 文件夹收起态（画布统一文件夹外观）：
 * 顶部一枚折耳标签 + 文件夹图标 + 成员数量角标；卡片主体列出内含卡片 / 图片 / 文件数量与前几条标题摘要。
 * 点击或双击整张文件夹：进入浮纸面逐张查看；拖动卡片或外部文件悬停时呈橙色落点高光。
 */
export const StackNode = memo(function StackNode({ id, data, selected }) {
  const api = useCanvasApi();
  const title = String(data.stackTitle || "未命名文件夹");
  const memberIds = Array.isArray(data.memberIds) ? data.memberIds : [];
  const memberTitles = Array.isArray(data.memberTitles) ? data.memberTitles.filter(Boolean) : [];
  const count = memberIds.length;
  const kindSummary = String(data.kindSummary || "");
  const previewTitles = memberTitles.slice(0, 3);
  const dropOver = data.dropOver === true;
  const expand = () => {
    if (typeof api.expandStack === "function") api.expandStack(id);
  };

  return (
    <div
      className="stack-shell"
      data-selected={selected ? "true" : undefined}
      data-drop-over={dropOver ? "true" : undefined}
    >
      <span className="stack-tab" aria-hidden="true">
        <svg viewBox="0 0 18 14" width="15" height="12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
          <path d="M1.6 3.2a1.2 1.2 0 0 1 1.2-1.2h3.4l1.5 1.6h7.5a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H2.8a1.2 1.2 0 0 1-1.2-1.2z" />
        </svg>
      </span>
      <div className="stack-backings" aria-hidden="true">
        {BACKINGS.map((layer) => (
          <span key={layer} className="stack-backing" data-layer={layer} />
        ))}
      </div>

      <div
        className="stack-card"
        role="button"
        tabIndex={0}
        title={`${title}：${count} 项内容。点一下打开文件夹，Esc 或点「收拢」还原`}
        onClick={(event) => {
          event.stopPropagation();
          expand();
        }}
        onDoubleClick={(event) => {
          event.stopPropagation();
          expand();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          expand();
        }}
      >
        {SIDES.map((side) => (
          <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={POS[side]} isConnectable />
        ))}
        {SIDES.map((side) => (
          <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={POS[side]} isConnectable />
        ))}

        <div className="stack-head">
          <span className="stack-kicker">
            <svg viewBox="0 0 18 14" width="12" height="10" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" aria-hidden="true">
              <path d="M1.6 3.2a1.2 1.2 0 0 1 1.2-1.2h3.4l1.5 1.6h7.5a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H2.8a1.2 1.2 0 0 1-1.2-1.2z" />
            </svg>
            文件夹
          </span>
          {data.locked ? <span className="stack-locked">已锁定</span> : null}
        </div>
        <div className="stack-title">{title}</div>
        <div className="stack-summary">
          {kindSummary ? <span className="stack-kinds">{kindSummary}</span> : null}
          {previewTitles.length ? (
            <span className="stack-preview">
              {previewTitles.map((text) => `「${text}」`).join("、")}
              {count > previewTitles.length ? ` 等 ${count} 项` : ""}
            </span>
          ) : (
            <span className="stack-preview">点开看看这个文件夹里有什么</span>
          )}
        </div>
        <div className="stack-foot">
          <span className="stack-hint">{dropOver ? "松手收进这个文件夹" : "点一下打开文件夹"}</span>
        </div>
        <span className="stack-badge" aria-label={`${count} 项内容`}>{count}</span>
      </div>
    </div>
  );
});
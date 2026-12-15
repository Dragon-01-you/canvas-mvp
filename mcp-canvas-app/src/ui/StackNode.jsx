import { memo } from "react";
import { Handle, Position } from "@xyflow/react";
import { SIDES } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";

const POS = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

/** 衬底最多三张：再多只是重复的边角，反而看不清是一叠。 */
const BACKINGS = [1, 2, 3];

/**
 * 牌堆收起态：主卡沿用首成员的宽高，底下三张错位微旋衬底说自己是一叠。
 * 右上角一枚朱红成员数角标，中央写叠标题与成员摘要。
 * 点击或双击整张叠：把人送进摊开模式（由 App 的浮纸面承载），本组件只管「看起来是一叠」。
 */
export const StackNode = memo(function StackNode({ id, data, selected }) {
  const api = useCanvasApi();
  const title = String(data.stackTitle || "未命名牌堆");
  const memberIds = Array.isArray(data.memberIds) ? data.memberIds : [];
  const memberTitles = Array.isArray(data.memberTitles) ? data.memberTitles.filter(Boolean) : [];
  const count = memberIds.length;
  const summary = memberTitles.slice(0, 2).map((text) => `「${text}」`).join("、");
  const expand = () => {
    if (typeof api.expandStack === "function") api.expandStack(id);
  };

  return (
    <div className="stack-shell" data-selected={selected ? "true" : undefined}>
      <div className="stack-backings" aria-hidden="true">
        {BACKINGS.map((layer) => (
          <span key={layer} className="stack-backing" data-layer={layer} />
        ))}
      </div>

      <div
        className="stack-card"
        role="button"
        tabIndex={0}
        title={`${title}：${count} 张卡。点一下摊开，Esc 或点「收拢」还原`}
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
          <span className="stack-kicker">一叠</span>
          {data.locked ? <span className="stack-locked">已锁定</span> : null}
        </div>
        <div className="stack-title">{title}</div>
        <div className="stack-summary">
          {summary ? `含 ${summary}` : "点开看看这一叠里有什么"}
          {count > 2 ? ` 等 ${count} 张` : ""}
        </div>
        <div className="stack-foot">
          <span className="stack-hint">点一下摊开</span>
        </div>
        <span className="stack-badge" aria-label={`${count} 张卡`}>{count}</span>
      </div>
    </div>
  );
});

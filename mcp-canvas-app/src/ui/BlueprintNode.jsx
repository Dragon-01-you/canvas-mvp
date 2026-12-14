import { memo, useMemo } from "react";
import { Handle, Position } from "@xyflow/react";
import { SIDES } from "./canvas-model.js";

const POS = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

function svgOf(text) {
  const match = String(text || "").match(/<svg[\s\S]*?<\/svg>/i);
  return match ? match[0] : "";
}

/** 透明底矢量原理蓝图：无实底外框，纯黑（夜间象牙）线框直接印在微点阵底纸上。 */
export const BlueprintNode = memo(function BlueprintNode({ data }) {
  const markup = useMemo(() => svgOf(data.text), [data.text]);

  return (
    <div className="blueprint-node">
      {SIDES.map((side) => (
        <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={POS[side]} isConnectable />
      ))}
      {SIDES.map((side) => (
        <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={POS[side]} isConnectable />
      ))}
      {markup ? (
        <div style={{ width: "100%", height: "100%" }} dangerouslySetInnerHTML={{ __html: markup }} />
      ) : (
        <div className="media-empty">这段正文里没有可渲染的矢量图</div>
      )}
      <span className="blueprint-label">原理蓝图 · 透明底矢量</span>
    </div>
  );
});

import { useEffect, useState } from "react";
import { EdgeLabelRenderer, getBezierPath, getSmoothStepPath } from "@xyflow/react";
import { useCanvasApi } from "./api.js";

const STRENGTH_CLASS = { dashed: "is-dashed", dotted: "is-dotted" };

/**
 * 胶囊底托连线：关系词包在实底细框胶囊里，正压在线段中点，双击可改。
 * 线宽与胶囊字号按 1 / var(--scale) 反比稳住，远景也不糊成蚂蚁字。
 */
export function PillEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  markerEnd,
  selected,
}) {
  const api = useCanvasApi();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState((data && data.label) || "");

  const route = (data && data.route) || "ortho";
  const [path, labelX, labelY] = route === "curve"
    ? getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, curvature: 0.32 })
    : getSmoothStepPath({
      sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition,
      borderRadius: 14, offset: 18,
    });

  const strength = STRENGTH_CLASS[data && data.strength] || "";
  const label = (data && data.label) || "";
  const editNonce = (data && data.editNonce) || 0;

  // 右键菜单喊「改关系标签」：带一个一次性暗号过来，这里就地开写。
  useEffect(() => {
    if (!editNonce) return;
    setDraft(label);
    setEditing(true);
    // 只认暗号变化，别把正在打的字冲掉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editNonce]);

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next !== label) api.updateEdgeLabel(id, next);
  };

  return (
    <>
      <path
        id={id}
        className={`edge-line ${selected ? "is-selected" : ""} ${strength}`}
        data-route={route}
        d={path}
        markerEnd={markerEnd}
      />
      <path className="edge-hit" d={path} />
      {label || editing ? (
        <EdgeLabelRenderer>
          <div
            className={`edge-pill nodrag nopan${selected ? " is-selected" : ""}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              setDraft(label);
              setEditing(true);
            }}
          >
            {editing ? (
              <input
                className="edge-pill-input"
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commit();
                  if (event.key === "Escape") {
                    setDraft(label);
                    setEditing(false);
                  }
                }}
                onPointerDown={(event) => event.stopPropagation()}
              />
            ) : label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

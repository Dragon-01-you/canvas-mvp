import { useState } from "react";
import { EdgeLabelRenderer, getBezierPath, getSmoothStepPath } from "@xyflow/react";
import { useCanvasApi } from "./api.js";

const STRENGTH_CLASS = { dashed: "is-dashed", dotted: "is-dotted" };

/** 胶囊底托连线：关系词包在实底细框胶囊里，正压在线段中点，双击可改。 */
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

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next !== label) api.updateEdgeLabel(id, next);
  };

  return (
    <>
      <path id={id} className={`edge-line ${selected ? "is-selected" : ""} ${strength}`} d={path} markerEnd={markerEnd} />
      <path className="edge-hit" d={path} />
      {label || editing ? (
        <EdgeLabelRenderer>
          <div
            className="edge-pill nodrag nopan"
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

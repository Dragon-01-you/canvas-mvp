import { useMemo } from "react";
import { diffLines } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";

/**
 * 原地半透硫酸描图纸：渲染在目标节点正上方微偏 6px。
 * 人点「● 印入」才落盘，点「掀开」原卡一字不动。
 */
export function ProposalOverlay({ proposal, text }) {
  const api = useCanvasApi();
  const lines = useMemo(() => {
    if (!proposal) return [];
    return diffLines(proposal.beforeText || text || "", proposal.afterText || text || "");
  }, [proposal, text]);

  if (!proposal) return null;

  return (
    <div
      className="proposal nodrag nopan nowheel"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      role="group"
      aria-label="AI 修改提案"
    >
      <span className="proposal-corner" aria-hidden="true" />
      <div className="proposal-head">
        <span>AI 提案 · 硫酸纸</span>
        <span>{proposal.origin && proposal.origin.kind === "human" ? "人手" : "机器"}</span>
      </div>
      <div>
        {lines.map((line, index) => (
          <div key={index} className={`diff-line ${line.kind}`}>
            <span className="sign">{line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}</span>
            <span>{line.text || " "}</span>
          </div>
        ))}
      </div>
      <div className="proposal-actions">
        <button
          type="button"
          className="proposal-btn stamp"
          onClick={() => api.resolveProposal(proposal.id, "accept")}
        >
          ● 印入
        </button>
        <button
          type="button"
          className="proposal-btn"
          onClick={() => api.resolveProposal(proposal.id, "reject")}
        >
          掀开
        </button>
      </div>
    </div>
  );
}

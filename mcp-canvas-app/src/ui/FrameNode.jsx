import { memo } from "react";

/** 分组画框：只做底衬与标题，不接把手、不参与拖动，免得误以为能带走子卡。 */
export const FrameNode = memo(function FrameNode({ data }) {
  return (
    <div className="frame-node">
      <div className="frame-label" title={data.label}>
        {data.label}
        {data.folded ? " · 半折" : ""}
      </div>
    </div>
  );
});

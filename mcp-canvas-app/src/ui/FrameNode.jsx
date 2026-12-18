import { memo } from "react";

/**
 * 分组容器：一层虚线底衬加一枚标题，整框可拖动。
 * 起拖时 App 会认下框内卡片，一起挪；分组不写归属字段，卡片仍各存各的坐标。
 */
export const FrameNode = memo(function FrameNode({ data }) {
  return (
    <div className="frame-node" title="拖动空心处：框内卡片整组一起走">
      <div className="frame-label" title={data.label}>
        {data.label}
      </div>
    </div>
  );
});

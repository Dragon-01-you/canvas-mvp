/**
 * 玄关用到的矢量标：正式几何 XH 标、4 枚 1px 单色通道图标、匣底几何微图。
 * 一律 fill="currentColor" 或 1px 描边 currentColor，随日夜色阶同步。
 */

/** 官方 XH Core Interlock 几何路径，尺寸可缩，颜色跟当前墨色。 */
export function XhMark({ size = 16 }) {
  return (
    <svg viewBox="0 0 128 128" width={size} height={size} aria-label="Xinhuo XH" role="img">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M 116.000,104.000 L 116.000,10.000 L 103.000,10.000 L 103.000,52.756 L 67.000,58.501 L 67.000,13.000 L 60.000,13.000 L 54.972,10.535 L 35.000,51.277 L 15.028,10.535 L 4.972,15.465 L 28.763,64.000 L 4.972,112.535 L 15.028,117.465 L 35.000,76.723 L 54.972,117.465 L 60.000,115.000 L 67.000,115.000 L 67.000,68.222 L 103.000,62.478 L 103.000,108.000 L 112.000,108.000 Z M 54.000,90.037 L 41.237,64.000 L 54.000,37.963 Z M 32.823,60.058 L 32.811,59.838 L 32.820,59.617 L 32.851,59.399 L 32.904,59.184 L 32.977,58.976 L 33.070,58.775 L 33.182,58.585 L 33.312,58.407 L 33.460,58.242 L 33.622,58.093 L 33.799,57.960 L 33.987,57.846 L 34.186,57.750 L 34.394,57.674 L 34.608,57.619 L 34.826,57.585 L 35.046,57.573 L 35.267,57.582 L 35.485,57.613 L 35.700,57.666 L 35.908,57.739 L 36.109,57.832 L 36.299,57.944 L 36.477,58.074 L 36.642,58.222 L 36.791,58.384 L 36.924,58.561 L 37.038,58.749 L 37.134,58.948 L 37.210,59.156 L 37.265,59.370 L 37.299,59.588 L 38.177,67.942 L 38.189,68.162 L 38.180,68.383 L 38.149,68.601 L 38.096,68.816 L 38.023,69.024 L 37.930,69.225 L 37.818,69.415 L 37.688,69.593 L 37.540,69.758 L 37.378,69.907 L 37.201,70.040 L 37.013,70.154 L 36.814,70.250 L 36.606,70.326 L 36.392,70.381 L 36.174,70.415 L 35.954,70.427 L 35.733,70.418 L 35.515,70.387 L 35.300,70.334 L 35.092,70.261 L 34.891,70.168 L 34.701,70.056 L 34.523,69.926 L 34.358,69.778 L 34.209,69.616 L 34.076,69.439 L 33.962,69.251 L 33.866,69.052 L 33.790,68.844 L 33.735,68.630 L 33.701,68.412 Z"
      />
    </svg>
  );
}

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

const CHANNELS = [
  {
    key: "github",
    title: "GitHub · 代码与草稿仓库",
    path: (
      <>
        <circle cx="12" cy="12" r="6.2" {...STROKE} />
        <path d="M12 5.8v3.2M12 9l-3.2 2.4M12 9l3.2 2.4" {...STROKE} />
        <circle cx="8.4" cy="15.6" r="1.5" {...STROKE} />
        <circle cx="15.6" cy="15.6" r="1.5" {...STROKE} />
      </>
    ),
  },
  {
    key: "douyin",
    title: "抖音 · 短视频记录",
    path: (
      <>
        <path d="M13.4 5.2v8.6a3 3 0 1 1-3-3" {...STROKE} />
        <path d="M13.4 5.2c.4 2.2 1.6 3.4 3.6 3.6" {...STROKE} />
      </>
    ),
  },
  {
    key: "xiaohongshu",
    title: "小红书 · 图文笔记",
    path: (
      <>
        <path d="M6.4 5.4h4.2v13.2l-2.1-1.8-2.1 1.8z" {...STROKE} />
        <path d="M13.2 5.4h4.2v13.2l-2.1-1.8-2.1 1.8z" {...STROKE} />
      </>
    ),
  },
  {
    key: "wechat",
    title: "公众号 · 长文",
    path: (
      <>
        <path d="M4.6 6.4h14.8v9.4H9.2L5.8 18.4v-2.6H4.6z" {...STROKE} />
        <path d="M8.2 10.4h7.6M8.2 12.6h4.6" {...STROKE} />
      </>
    ),
  },
];

/** 左栏底部微通道：一条细横线下面 4 枚 1px 单色细描边按钮。 */
export function ChannelRow() {
  return (
    <div className="channels">
      {CHANNELS.map((item) => (
        <button key={item.key} type="button" className="channel-btn" title={item.title} aria-label={item.title}>
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">{item.path}</svg>
        </button>
      ))}
    </div>
  );
}

/** 匣底 1px 单色细线几何微图：盒模型 / 知识图 / 树形分支，按匣轮换。 */
export function FolderGlyph({ variant = 0 }) {
  if (variant === 1) {
    return (
      <svg className="folder-glyph" viewBox="0 0 160 34" aria-hidden="true">
        <g {...STROKE}>
          <path d="M80 6v8M80 14 30 28M80 14l50 14" />
          <rect x="4" y="24" width="16" height="9" />
          <rect x="140" y="24" width="16" height="9" />
          <circle cx="80" cy="6" r="2.6" />
          <circle cx="80" cy="14" r="1.8" />
        </g>
      </svg>
    );
  }
  if (variant === 2) {
    return (
      <svg className="folder-glyph" viewBox="0 0 160 34" aria-hidden="true">
        <g {...STROKE}>
          <rect x="8" y="5" width="22" height="10" />
          <rect x="52" y="5" width="22" height="10" />
          <rect x="8" y="22" width="22" height="9" />
          <rect x="52" y="22" width="22" height="9" />
          <path d="M30 10h22M30 10v16M52 26H30M74 10h20v21h40M74 26h60" />
          <rect x="128" y="24" width="24" height="9" />
        </g>
      </svg>
    );
  }
  return (
    <svg className="folder-glyph" viewBox="0 0 160 34" aria-hidden="true">
      <g {...STROKE}>
        <rect x="8" y="4" width="144" height="26" />
        <rect x="24" y="12" width="112" height="10" />
        <path d="M8 4l10 8M152 4l-10 8M8 30l10-8M152 30l-10-8" />
        <path d="M40 17h80" strokeDasharray="2 4" />
      </g>
    </svg>
  );
}

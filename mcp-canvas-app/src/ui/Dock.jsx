function Icon({ children }) {
  return (
    <svg viewBox="0 0 18 18" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

const ICONS = {
  select: <Icon><path d="M4 3.2 14 9l-4.4 1.2L7.4 15z" /></Icon>,
  pan: <Icon><path d="M6 8.2V4.6a1.1 1.1 0 0 1 2.2 0v3M8.2 7.4V3.9a1.1 1.1 0 0 1 2.2 0v3.6M10.4 7.8V5.2a1.1 1.1 0 0 1 2.2 0v5.4c0 2.4-1.6 4-4 4s-3.2-.9-4.4-2.6L3 9.6a1.1 1.1 0 0 1 1.8-1.2l1.2 1.4" /></Icon>,
  card: <Icon><rect x="3" y="4" width="12" height="10" rx="1" /><path d="M9 7.2v3.6M7.2 9h3.6" /></Icon>,
  group: <Icon><rect x="3" y="4" width="12" height="10" rx="1" strokeDasharray="3 2.4" /></Icon>,
  fit: <Icon><path d="M3.4 6.6V3.6h3M14.6 6.6V3.6h-3M3.4 11.4v3h3M14.6 11.4v3h-3" /></Icon>,
  undo: <Icon><path d="M6.6 6.4H3.4V3.2" /><path d="M3.6 6.2A6 6 0 1 1 4 12.6" /></Icon>,
  redo: <Icon><path d="M11.4 6.4h3.2V3.2" /><path d="M14.4 6.2A6 6 0 1 0 14 12.6" /></Icon>,
  ask: <Icon><path d="M9 3.2v3.4M9 11.4v3.4M3.2 9h3.4M11.4 9h3.4M5.1 5.1l2 2M10.9 10.9l2 2M12.9 5.1l-2 2M7.1 10.9l-2 2" /></Icon>,
};

export function Dock({
  tool,
  onTool,
  onAddCard,
  onAddGroup,
  onFit,
  zoomPct,
  onResetZoom,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  detectiveOpen,
  onToggleDetective,
  onAskAi,
}) {
  return (
    <div className="dock" role="toolbar" aria-label="画布工具">
      <button type="button" className="dock-btn" data-active={tool === "select"} title="选择（框选与拖卡）" aria-label="选择" onClick={() => onTool("select")}>
        {ICONS.select}
      </button>
      <button type="button" className="dock-btn" data-active={tool === "pan"} title="平移（拖拽空白画布）" aria-label="平移" onClick={() => onTool("pan")}>
        {ICONS.pan}
      </button>
      <span className="dock-sep" aria-hidden="true" />
      <button type="button" className="dock-btn" title="新建卡（双击空白也行）" aria-label="新建卡" onClick={onAddCard}>
        {ICONS.card}
      </button>
      <button type="button" className="dock-btn" title="新建分组" aria-label="新建分组" onClick={onAddGroup}>
        {ICONS.group}
      </button>
      <button type="button" className="dock-btn" title="全览适应" aria-label="全览" onClick={onFit}>
        {ICONS.fit}
      </button>
      <span className="dock-sep" aria-hidden="true" />
      <button type="button" className="dock-btn" title="问 AI：把当前选中的这张卡作为指针发出去" aria-label="问 AI" onClick={onAskAi}>
        {ICONS.ask}
      </button>
      <span className="dock-sep" aria-hidden="true" />
      <button type="button" className="dock-zoom" title="缩放百分比，点一下回到 100%" onClick={onResetZoom}>
        {zoomPct}%
      </button>
      <span className="dock-sep" aria-hidden="true" />
      <button type="button" className="dock-btn" title="撤销（Ctrl+Z）" aria-label="撤销" disabled={!canUndo} onClick={onUndo}>
        {ICONS.undo}
      </button>
      <button type="button" className="dock-btn" title="重做（Ctrl+Shift+Z）" aria-label="重做" disabled={!canRedo} onClick={onRedo}>
        {ICONS.redo}
      </button>
      <span className="dock-sep" aria-hidden="true" />
      <button
        type="button"
        className="detective-dot"
        data-on={detectiveOpen ? "true" : "false"}
        title="暗线侦探 · 只读"
        aria-label="暗线侦探"
        onClick={onToggleDetective}
      />
    </div>
  );
}

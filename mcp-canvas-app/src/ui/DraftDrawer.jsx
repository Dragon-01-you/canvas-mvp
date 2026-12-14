/**
 * 左下「过程草稿抽屉」：半折不删，收进主视野之外，随时能翻回来。
 * 只改 foldedGroupId / archiveTier，绝不删节点 id。
 */
export function DraftDrawer({ open, items, onToggle, onUnfold, onFocus }) {
  if (!items.length) return null;
  return (
    <>
      <button type="button" className="drawer-tab" title="过程草稿抽屉（半折保留，不删）" onClick={onToggle}>
        过程草稿 <span style={{ fontFamily: "var(--font-mono)", color: "var(--ink-3)" }}>{items.length}</span>
      </button>
      {open ? (
        <div className="panel drawer-panel" role="dialog" aria-label="过程草稿抽屉">
          <div className="panel-head">
            <span>过程草稿 · 半折</span>
            <button type="button" className="icon-btn" aria-label="收起" title="收起" onClick={onToggle}>×</button>
          </div>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="drawer-item"
              title={item.kind === "group" ? "这个分组里还有卡，点一下飞过去" : "点一下展开回主视野"}
              onClick={() => (item.kind === "group" ? onFocus(item.id) : onUnfold(item.id))}
            >
              <span>{item.label}</span>
              <small>{item.kind === "group" ? `组 ${item.count}` : "展开"}</small>
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

/**
 * 左下「过程草稿抽屉」：半折不删，收进主视野之外，随时能翻回来。
 * 只改 foldedGroupId / archiveTier，绝不删节点 id。
 */
export function DraftDrawer({ open, items, query, onQuery, onToggle, onUnfold }) {
  const keyword = String(query || "").trim().toLowerCase();
  const hits = keyword
    ? items.filter((item) => String(item.search || item.label || "").toLowerCase().includes(keyword))
    : items;

  return (
    <>
      <button
        type="button"
        className="drawer-tab"
        data-empty={items.length ? "false" : "true"}
        title="过程草稿抽屉：半折保留，不删 id"
        onClick={onToggle}
      >
        过程草稿 <span className="drawer-count">{items.length}</span>
      </button>
      {open ? (
        <div className="panel drawer-panel" role="dialog" aria-label="过程草稿抽屉">
          <div className="panel-head">
            <span>过程草稿 · 半折</span>
            <button type="button" className="icon-btn" aria-label="收起" title="收起" onClick={onToggle}>×</button>
          </div>
          <input
            className="param-input drawer-search"
            type="search"
            value={query}
            placeholder="按标题或正文关键字搜草稿…"
            onChange={(event) => onQuery(event.target.value)}
          />
          {!items.length ? (
            <p className="drawer-empty">
              右键任意卡点「先放一边」，草稿卡会留在这里不删 id。
            </p>
          ) : null}
          {items.length && !hits.length ? (
            <p className="drawer-empty">这一堆草稿里没有命中「{String(query).trim()}」的。</p>
          ) : null}
          {hits.map((item) => (
            <div key={item.id} className="drawer-item">
              <button
                type="button"
                className="drawer-meta"
                title={item.kind === "group" ? "这个分组里还有卡，点一下展开并飞过去" : "点一下展开并飞到这张草稿卡"}
                onClick={() => onUnfold(item.id)}
              >
                <span className="drawer-title">{item.label}</span>
                <small>{item.snippet || (item.kind === "group" ? `组内 ${item.count} 张` : "半折草稿")}</small>
              </button>
              <button
                type="button"
                className="text-btn drawer-unfold"
                title="拿回画布：展开并平移聚焦过去"
                onClick={() => onUnfold(item.id)}
              >
                拿回画布
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

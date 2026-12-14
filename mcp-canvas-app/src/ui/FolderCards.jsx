import { FolderGlyph } from "./HomeMarks.jsx";

/** 计数统一补两位：06 封存 · 03 待破，一眼对齐，不抖。 */
function pad(value) {
  return String(Math.max(0, Number(value) || 0)).padStart(2, "0");
}

/**
 * 平口拇指槽藏品匣：顶边一条平口，正中挖一枚内凹 U 槽。
 * 索引纸片插在「顶部袋口」后层：静置从 U 槽两侧探出 12px 纸角与半个标签，
 * 悬停时整匣微抬、纸片向上抽出 14px，完整露出「NO.XX · 最近一张卡名」。
 * 前袋（folder-front）盖住纸片下半，形成真实的前后纸袋层次。
 */
export function FolderCard({ folder, variant = 0, copy, onOpen }) {
  const items = Array.isArray(folder.items) ? folder.items : [];
  return (
    <button type="button" className="folder-card" onClick={() => onOpen(folder)} title={folder.title}>
      <span className="folder-slip">
        <span className="slip-no">NO.{pad(items.length)}</span>
        <span className="slip-title">{folder.latestCardTitle || copy.emptyFolder}</span>
      </span>
      <span className="folder-front" aria-hidden="true" />
      <span className="thumb-notch" aria-hidden="true" />
      <span className="folder-head">
        <span className="folder-title">{folder.title}</span>
        <span className="folder-count">
          {pad(folder.sealedCount)} {copy.sealed} · {pad(folder.activeCount)} {copy.active}
        </span>
      </span>
      <span className="folder-foot">
        <FolderGlyph variant={variant} />
      </span>
    </button>
  );
}

/** 深松烟墨 SKILL 匣：暗底、顶部对称抽纸、极微朱砂胶囊标、暗底线稿蓝图。 */
export function SkillSlab({ copy, count, onOpen }) {
  return (
    <button type="button" className="folder-card is-slab" onClick={onOpen} title={copy.skillDrawerTitle}>
      <span className="folder-slip is-slab">
        <span className="slip-no">SKILL</span>
        <span className="slip-title">{copy.skillBoxNote}</span>
      </span>
      <span className="folder-front" aria-hidden="true" />
      <span className="thumb-notch is-slab" aria-hidden="true" />
      <span className="slab-head">
        <span className="slab-pill">SKILL</span>
        <span className="slab-count">{pad(count)}</span>
      </span>
      <span className="slab-title">{copy.skillBoxTitle}</span>
      <span className="slab-note">{copy.skillBoxNote}</span>
      <span className="slab-blueprint" aria-hidden="true">
        <svg viewBox="0 0 160 40">
          <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
            <path d="M6 32h148" strokeDasharray="3 5" />
            <rect x="14" y="10" width="34" height="14" />
            <rect x="64" y="6" width="34" height="18" />
            <rect x="114" y="12" width="34" height="12" />
            <path d="M48 17h16M98 15h16" />
            <circle cx="64" cy="33" r="1.6" />
          </g>
        </svg>
      </span>
    </button>
  );
}

/** 虚线新建槽：点开原地填名，提交才建匣；取消就退回虚线空槽。 */
export function NewTopicSlot({ copy, creating, draft, busy, onStart, onDraft, onSubmit, onCancel }) {
  if (!creating) {
    return (
      <button type="button" className="folder-card is-new" onClick={onStart}>
        <span className="new-plus" aria-hidden="true">+</span>
        <span className="new-label">{copy.newFolder}</span>
      </button>
    );
  }
  return (
    <div className="folder-card is-new is-editing">
      <form
        className="new-form"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(draft);
        }}
      >
        <input
          className="modal-input"
          value={draft}
          autoFocus
          maxLength={40}
          placeholder={copy.newFolderPlaceholder}
          onChange={(event) => onDraft(event.target.value)}
        />
        <div className="new-acts">
          <button type="submit" className="text-btn primary" disabled={busy}>{busy ? copy.busy : copy.confirm}</button>
          <button type="button" className="text-btn" onClick={onCancel}>{copy.cancel}</button>
        </div>
      </form>
    </div>
  );
}

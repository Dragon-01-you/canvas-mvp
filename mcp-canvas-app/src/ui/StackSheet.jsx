import { useEffect, useMemo, useRef, useState } from "react";
import { titleOf } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";

const IMAGE_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const PDF_RE = /\.pdf$/i;
const TEXT_FILE_RE = /\.(md|markdown|txt|sql|json|csv|py|js|mjs|jsx|ts|tsx|html|css|log|ya?ml)$/i;

/** 成员卡摘要：标题之外的首行正文，最多留 40 字。 */
function snippetOf(text) {
  const lines = String(text || "").split("\n");
  const index = lines.findIndex((line) => line.trim());
  const rest = lines.slice(index + 1).map((line) => line.trim()).filter(Boolean).join(" ");
  const clean = rest.replace(/^[-*+]\s*/, "").replace(/^>\s*/, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return clean.length > 40 ? `${clean.slice(0, 40)}…` : clean;
}

/** 成员卡此刻的落点：file 卡认文件名，其余读正文首行。 */
function labelOf(node) {
  const raw = String(node.data?.text || node.data?.label || node.data?.file || "");
  return titleOf(raw, 30) || "空白卡";
}

function extOf(file) {
  const hit = String(file || "").match(/\.([A-Za-z0-9]+)$/);
  return hit ? hit[1].toUpperCase() : "FILE";
}

function fileNameOf(file) {
  return String(file || "").split("/").pop() || "未命名文件";
}

/** 图片成员：通过只读素材通道取回小缩略图；读不到时退回扩展名徽标，绝不空白。 */
function ImageThumb({ file, caption }) {
  const api = useCanvasApi();
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    setSrc("");
    if (!file || typeof api.readAsset !== "function" || api.assetOffline) return () => { alive = false; };
    api.readAsset(file)
      .then((res) => {
        if (!alive) return;
        if (res && res.dataUri) setSrc(res.dataUri);
      })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  if (src) {
    return <img className="stack-member-thumb" src={src} alt={caption} draggable={false} />;
  }
  return (
    <div className="stack-member-thumb is-empty">
      <span className="stack-member-ext">{extOf(file)}</span>
    </div>
  );
}

/** 文本 / 代码成员：展示扩展名徽标与前几行摘录，全文留给右侧纸面窗。 */
function TextFileExcerpt({ file }) {
  const api = useCanvasApi();
  const [excerpt, setExcerpt] = useState("");
  useEffect(() => {
    let alive = true;
    setExcerpt("");
    if (!file || typeof api.readAsset !== "function" || api.assetOffline) return () => { alive = false; };
    api.readAsset(file, { offset: 0, maxChars: 320 })
      .then((res) => {
        if (!alive) return;
        if (res && res.kind === "text") setExcerpt(String(res.text || "").split("\n").slice(0, 4).join("\n"));
      })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  return (
    <pre className="stack-member-excerpt">{excerpt || "（双击「读全文」查看这个文件）"}</pre>
  );
}

/** 成员卡正文：图片给缩略图，PDF 给扩展名徽标，文本 / 代码给徽标加摘录，文本卡给标题与摘要。 */
function MemberBody({ node }) {
  const file = String(node.data?.file || "");
  if (!file) {
    return <p className="stack-member-snippet">{snippetOf(node.data?.text) || "（没有更多正文）"}</p>;
  }
  const caption = fileNameOf(file);
  if (IMAGE_RE.test(file)) {
    return (
      <div className="stack-member-media">
        <ImageThumb file={file} caption={caption} />
      </div>
    );
  }
  if (PDF_RE.test(file)) {
    return (
      <div className="stack-member-file">
        <span className="stack-member-ext">{extOf(file)}</span>
        <span className="stack-member-filename">{caption}</span>
      </div>
    );
  }
  if (TEXT_FILE_RE.test(file)) {
    return (
      <div className="stack-member-file">
        <span className="stack-member-ext">{extOf(file)}</span>
        <span className="stack-member-filename">{caption}</span>
        <TextFileExcerpt file={file} />
      </div>
    );
  }
  return (
    <div className="stack-member-file">
      <span className="stack-member-ext">{extOf(file)}</span>
      <span className="stack-member-filename">{caption}</span>
    </div>
  );
}

/**
 * 文件夹摊开态：一张居中浮纸面，顶部写文件夹标题，正文按宽窄给网格或单列。
 * 背幕只是柔淡的一层，背后画布仍看得清；点背幕或按 Esc 收拢，不换整页路由。
 * 每张未锁定成员卡都可按住拖出纸面，松手落在画布任意坐标；也保留「移出文件夹」按钮兜底。
 */
export function StackSheet({ stackId, meta, nodes, narrow, highlightedMemberId = "" }) {
  const api = useCanvasApi();
  const [draggingId, setDraggingId] = useState("");
  const [dragGhost, setDragGhost] = useState(null);
  const paperRef = useRef(null);
  const dragRef = useRef(null);
  const memberRefs = useRef({});
  const entry = (meta && meta.nodesMeta ? meta.nodesMeta[stackId] : null) || {};
  const memberIds = Array.isArray(entry.memberIds) ? entry.memberIds : [];
  const memberKey = memberIds.join("|");
  const members = useMemo(
    () => memberIds
      .map((id) => nodes.find((node) => node.id === id))
      .filter(Boolean),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [memberKey, nodes],
  );
  const title = String(entry.stackTitle || titleOf(members[0]?.data?.text || "") || "未命名文件夹");
  const fanLayout = narrow ? "list" : (entry.fanLayout === "list" ? "list" : "grid");

  const close = () => {
    if (typeof api.collapseStack === "function") api.collapseStack();
  };

  // 搜索命中文件夹内部成员时，自动把那张卡滚进视野并用柔和橙框提醒。
  useEffect(() => {
    if (!highlightedMemberId) return;
    const el = memberRefs.current[highlightedMemberId];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [highlightedMemberId, members.length]);

  // 指针拖出文件夹：兼容鼠标、触控板与触摸；松手落在纸面之外时落回画布对应坐标。
  useEffect(() => {
    const isInsidePaper = (clientX, clientY) => {
      const paper = paperRef.current;
      if (!paper) return true;
      const rect = paper.getBoundingClientRect();
      return clientX >= rect.left && clientX <= rect.right
        && clientY >= rect.top && clientY <= rect.bottom;
    };
    const onPointerMove = (event) => {
      const state = dragRef.current;
      if (!state || event.pointerId !== state.pointerId) return;
      const dx = event.clientX - state.startX;
      const dy = event.clientY - state.startY;
      if (!state.moved && dx * dx + dy * dy <= 36) return;
      state.moved = true;
      const outside = !isInsidePaper(event.clientX, event.clientY);
      setDraggingId(state.id);
      setDragGhost({
        id: state.id,
        label: state.label,
        x: event.clientX,
        y: event.clientY,
        outside,
      });
    };
    const onPointerUp = (event) => {
      const state = dragRef.current;
      if (!state || event.pointerId !== state.pointerId) return;
      dragRef.current = null;
      setDraggingId("");
      setDragGhost(null);
      if (!state.moved) return;
      if (isInsidePaper(event.clientX, event.clientY)) return;
      const flowPos = typeof api.screenToFlowPoint === "function"
        ? api.screenToFlowPoint(event.clientX, event.clientY)
        : null;
      if (flowPos) api.removeFromStack(state.id, stackId, flowPos);
      else api.removeFromStack(state.id, stackId);
    };
    const onPointerCancel = (event) => {
      const state = dragRef.current;
      if (!state || event.pointerId !== state.pointerId) return;
      dragRef.current = null;
      setDraggingId("");
      setDragGhost(null);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stackId]);

  // Esc 只收这一层：捕获阶段拦下，不让画布快捷键顺手把别的东西也清掉。
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      const tag = String(event.target && event.target.tagName ? event.target.tagName : "").toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="stack-sheet" data-layout={fanLayout} data-narrow={narrow ? "true" : undefined}>
      <div
        className="stack-sheet-scrim"
        role="presentation"
        onClick={close}
      />
      <section
        ref={paperRef}
        className="stack-sheet-paper"
        role="dialog"
        aria-label={`${title}：文件夹内容`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="stack-sheet-head">
          <div className="stack-sheet-title-block">
            <span className="stack-kicker">文件夹</span>
            <h3 className="stack-sheet-title">{title}</h3>
          </div>
          <span className="stack-sheet-count">{members.length} 项</span>
          {fanLayout === "list" || entry.fanLayout === "list" ? (
            <button
              type="button"
              className="text-btn"
              title="换成多列网格铺开"
              onClick={() => api.setStackLayout(stackId, "grid")}
            >
              网格
            </button>
          ) : (
            <button
              type="button"
              className="text-btn"
              title="换成单列顺序排开"
              onClick={() => api.setStackLayout(stackId, "list")}
            >
              单列
            </button>
          )}
          <button type="button" className="text-btn primary" title="收拢文件夹（Esc）" onClick={close}>
            收拢
          </button>
        </header>

        <div className="stack-sheet-hint nodrag nopan">
          按住未锁定的卡片拖回画布任意位置松手，或点「移出文件夹」
        </div>

        <div className="stack-sheet-body nodrag nopan nowheel">
          {members.length ? members.map((node) => {
            const locked = Boolean(node.data?.locked || entry.locked);
            const highlighted = highlightedMemberId === node.id;
            const isImage = IMAGE_RE.test(String(node.data?.file || ""));
            return (
              <article
                key={node.id}
                ref={(el) => { memberRefs.current[node.id] = el; }}
                className="stack-member"
                data-highlighted={highlighted ? "true" : undefined}
                data-dragging={draggingId === node.id ? "true" : undefined}
                data-media={isImage ? "image" : undefined}
                onPointerDown={(event) => {
                  if (locked) return;
                  if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") return;
                  if (event.target instanceof Element && event.target.closest("button, a, input, textarea, select")) return;
                  event.preventDefault();
                  dragRef.current = {
                    id: node.id,
                    label: labelOf(node),
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    moved: false,
                  };
                }}
              >
                <div className="stack-member-head">
                  <span className="stack-member-grip" aria-hidden="true">⋮⋮</span>
                  <span className="stack-member-title" title={labelOf(node)}>{labelOf(node)}</span>
                  {node.data?.locked ? <span className="stack-member-lock">已锁定</span> : null}
                </div>
                <MemberBody node={node} />
                <div className="stack-member-acts">
                  <button
                    type="button"
                    className="text-btn"
                    title="打开居中纸面，在更大的地方改这篇正文"
                    onClick={() => api.openSheet(node.id)}
                  >
                    读全文
                  </button>
                  <button
                    type="button"
                    className="text-btn"
                    disabled={locked}
                    title={locked ? "这张卡已锁定：先解锁再移出" : "移出文件夹：回到原坐标，原文一字不动"}
                    onClick={() => api.removeFromStack(node.id, stackId)}
                  >
                    移出文件夹
                  </button>
                </div>
              </article>
            );
          }) : (
            <p className="stack-sheet-empty">这个文件夹暂时没有成员：先拖一张卡或文件进收起态的文件夹里。</p>
          )}
        </div>
        <footer className="stack-sheet-foot">
          <span className="stack-sheet-note">打开文件夹只是换视野：每张卡的原生坐标与连线都没动；拖出的卡会落到你松手的位置。</span>
          <button type="button" className="text-btn" onClick={close}>收拢</button>
        </footer>
      </section>
      {dragGhost ? (
        <div
          className="stack-drag-ghost"
          data-outside={dragGhost.outside ? "true" : undefined}
          style={{ left: `${dragGhost.x}px`, top: `${dragGhost.y}px` }}
        >
          {dragGhost.outside ? `松手落回画布 · ${dragGhost.label}` : dragGhost.label}
        </div>
      ) : null}
    </div>
  );
}
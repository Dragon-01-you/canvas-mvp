import { useEffect, useMemo } from "react";
import { titleOf } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";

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

/**
 * 牌堆摊开态：一张居中浮纸面，顶部写叠标题，正文按宽窄给网格或单列。
 * 背幕只是柔淡的一层，背后画布仍看得清；点背幕或按 Esc 收拢，不换整页路由。
 * 每张子卡都能就地打开纸面改字、移出牌堆；移出只清归属，原生坐标一个字不动。
 */
export function StackSheet({ stackId, meta, nodes, narrow }) {
  const api = useCanvasApi();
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
  const title = String(entry.stackTitle || titleOf(members[0]?.data?.text || "") || "未命名牌堆");
  const fanLayout = narrow ? "list" : (entry.fanLayout === "list" ? "list" : "grid");

  const close = () => {
    if (typeof api.collapseStack === "function") api.collapseStack();
  };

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
        className="stack-sheet-paper"
        role="dialog"
        aria-label={`${title}：摊开的一叠`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="stack-sheet-head">
          <div className="stack-sheet-title-block">
            <span className="stack-kicker">摊开的一叠</span>
            <h3 className="stack-sheet-title">{title}</h3>
          </div>
          <span className="stack-sheet-count">{members.length} 张</span>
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
          <button type="button" className="text-btn primary" title="收成全叠（Esc）" onClick={close}>
            收拢
          </button>
        </header>

        <div className="stack-sheet-body nodrag nopan nowheel">
          {members.length ? members.map((node) => (
            <article key={node.id} className="stack-member">
              <div className="stack-member-head">
                <span className="stack-member-title" title={labelOf(node)}>{labelOf(node)}</span>
                {node.data?.locked ? <span className="stack-member-lock">已锁定</span> : null}
              </div>
              <p className="stack-member-snippet">{snippetOf(node.data?.text) || "（没有更多正文）"}</p>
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
                  disabled={node.data?.locked || entry.locked}
                  title={node.data?.locked ? "这张卡已锁定：先解锁再移出" : "移出牌堆：回原坐标，原文一字不动"}
                  onClick={() => api.removeFromStack(node.id, stackId)}
                >
                  移出牌堆
                </button>
              </div>
            </article>
          )) : (
            <p className="stack-sheet-empty">这一叠暂时没有成员：先拖一张卡进收起态的叠里。</p>
          )}
        </div>
        <footer className="stack-sheet-foot">
          <span className="stack-sheet-note">摊开只是换视野：每张卡的原生坐标与连线都没动。</span>
          <button type="button" className="text-btn" onClick={close}>收拢</button>
        </footer>
      </section>
    </div>
  );
}

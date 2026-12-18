import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BlueprintPreview, MarkdownView } from "./MarkdownView.jsx";
import { titleOf } from "./canvas-model.js";
import { extractBlueprintSvg } from "../core/blueprint.js";

/** 纸面能读的代码与日志后缀：双击这类文件卡直接进纸面。 */
const TEXT_RE = /\.(md|markdown|txt|sql|json|csv|py|js|mjs|jsx|ts|tsx|html|css|log|ya?ml)$/i;
const PDF_RE = /\.pdf$/i;

/** base64 数据地址 → 内存 Blob URL；调用方负责在收起时释放。 */
function blobUrlOf(dataUri) {
  const raw = String(dataUri || "");
  const comma = raw.indexOf(",");
  if (comma < 0) return "";
  const head = raw.slice(0, comma);
  const body = raw.slice(comma + 1);
  const isBase64 = /;base64/i.test(head);
  const binary = isBase64 ? atob(body) : decodeURIComponent(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
}

/** 提案差异：按行对齐，旧文划掉、新文加下划线，不做任何字符级炫技。 */
function ProposalDiff({ proposal, text }) {
  const before = String(text || "").split("\n");
  const after = String(proposal.afterText || "").split("\n");
  const max = Math.max(before.length, after.length);
  const rows = [];
  for (let i = 0; i < max; i += 1) {
    const oldLine = before[i];
    const newLine = after[i];
    if (oldLine === newLine) {
      if (oldLine !== undefined) rows.push({ kind: "same", line: oldLine, index: i });
      continue;
    }
    if (oldLine !== undefined) rows.push({ kind: "old", line: oldLine, index: i });
    if (newLine !== undefined) rows.push({ kind: "new", line: newLine, index: i });
  }
  return (
    <div className="sheet-diff" role="group" aria-label="待审修订">
      <div className="sheet-diff-head">
        <span className="sheet-diff-kicker">硫酸纸上的修订</span>
        <span className="sheet-diff-note">只有你点「印入」才落盘</span>
      </div>
      <pre className="sheet-diff-body">
        {rows.map((row) => (
          <span key={`${row.kind}-${row.index}`} className={`sheet-diff-line is-${row.kind}`}>
            {row.kind === "old" ? "− " : row.kind === "new" ? "+ " : "  "}
            {row.line || " "}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}

/**
 * 居中沉浸纸面：一张实色纸停在画布上方，背幕只轻轻退淡，背后画布仍然清楚。
 * 合上只提交正文，视野一概不动：人的缩放与偏移在开关纸面前后完全一致。
 */
export function SheetModal({
  node,
  meta,
  pairedCard,
  onSaveText,
  onResolveProposal,
  onRollback,
  onOpenVaultFile,
  onReadAsset,
  onClose,
  theme,
}) {
  const isNode = Boolean(node);
  const metaEntry = (meta && meta.nodesMeta ? meta.nodesMeta[node?.id] : null) || {};
  const file = String(node?.data?.file || "");
  const isPdf = isNode && (node.type === "media" || node.type === "file") && PDF_RE.test(file);
  const isCodeDoc = isNode && (node.type === "media" || node.type === "file") && TEXT_RE.test(file) && !isPdf;
  const isBlueprint = isNode && (
    node.type === "blueprint"
    || metaEntry.role === "frameless-media"
    || /<svg[\s>]/i.test(String(node.data?.text || ""))
  );
  const canEdit = isNode && !isPdf && !isCodeDoc && metaEntry.locked !== true;
  const original = String(node?.data?.text || "");
  const title = String(node?.data?.title || "").trim()
    || titleOf(original || file, 62)
    || (isPdf ? "纸面文档" : "未命名卡");

  const [draft, setDraft] = useState(original);
  const [mode, setMode] = useState("preview");
  const [pdfUrl, setPdfUrl] = useState("");
  const [pdfState, setPdfState] = useState("idle");
  const [pdfNote, setPdfNote] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const draftRef = useRef(original);
  const blobRef = useRef("");
  const closedRef = useRef(false);
  const proposal = node?.data?.proposal || null;

  draftRef.current = draft;

  // 换节点就换草稿：纸面永远对着当前这张卡，不把上一张的改动带过去。
  useEffect(() => {
    setDraft(original);
    draftRef.current = original;
    setMode(isBlueprint ? "split" : "preview");
    closedRef.current = false;
  }, [node?.id]);

  // PDF 数据按需取一次，转成内存 Blob URL；换文件、合上、卸载三处都释放。
  useEffect(() => {
    if (!isPdf || !file || typeof document === "undefined") return undefined;
    let alive = true;
    setPdfState("loading");
    setPdfNote("");
    (async () => {
      try {
        const res = onReadAsset ? await onReadAsset(file) : null;
        if (!alive) return;
        if (res && res.dataUri) {
          const url = blobUrlOf(res.dataUri);
          blobRef.current = url;
          setPdfUrl(url);
          setPdfState("ready");
        } else {
          setPdfState("fallback");
          setPdfNote(res && res.note ? res.note : "当前环境不内嵌 PDF：用系统默认阅读器打开更稳。");
        }
      } catch (err) {
        if (!alive) return;
        setPdfState("fallback");
        setPdfNote(`读取失败：${err && err.message ? err.message : err}`);
      }
    })();
    return () => {
      alive = false;
      const current = blobRef.current;
      blobRef.current = "";
      if (current) URL.revokeObjectURL(current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPdf, file, node?.id]);

  // Esc 与点纸面外都先提交再合上：捕获阶段拦下，不让画布快捷键先吃掉这次按键。
  useEffect(() => {
    if (!isNode) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNode]);

  if (!isNode) return null;

  function commitText() {
    if (!canEdit) return;
    const next = String(draftRef.current || "").replace(/\s+$/, "");
    if (next !== original) onSaveText(node.id, next);
  }

  function finish() {
    if (closedRef.current) return;
    closedRef.current = true;
    commitText();
    onClose();
  }

  async function rollback(targetVersion) {
    if (!onRollback || busy) return;
    setBusy(true);
    try {
      await onRollback(targetVersion);
      setHistoryOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision) {
    if (!proposal || !onResolveProposal || busy) return;
    setBusy(true);
    try {
      await onResolveProposal(proposal.id, decision);
    } finally {
      setBusy(false);
    }
  }

  const versions = pairedCard && Array.isArray(pairedCard.versions) ? pairedCard.versions : [];
  const currentVersion = pairedCard ? pairedCard.version : "";
  const kindLabel = isPdf ? "纸面文档" : isBlueprint ? "原理蓝图" : isCodeDoc ? "代码 / 日志" : "长文卡";

  return createPortal((
    <div className="sheet-layer" data-theme={theme === "dark" ? "dark" : undefined}>
      <div className="sheet-scrim" role="presentation" onClick={finish} />
      <section
        className="sheet-paper"
        role="dialog"
        aria-label={`${title}：居中纸面`}
        data-kind={isPdf ? "pdf" : isBlueprint ? "blueprint" : isCodeDoc ? "code" : "text"}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-head">
          <div className="sheet-title-block">
            <span className="sheet-kicker">{kindLabel}</span>
            <h2 className="sheet-title" title={title}>{title}</h2>
          </div>
          {pairedCard && pairedCard.cardPath ? (
            <div className="sheet-version">
              <span className="sheet-version-badge" title={pairedCard.cardPath}>{currentVersion || "v1.0"}</span>
              <button
                type="button"
                className="text-btn"
                aria-expanded={historyOpen}
                disabled={!versions.length}
                title={versions.length ? "只读翻看已保存的历史版本" : "这张画布还没有配对知识卡的历史版本"}
                onClick={() => setHistoryOpen((open) => !open)}
              >
                版本历史
              </button>
            </div>
          ) : null}
          {metaEntry.locked ? <span className="sheet-lock">已锁定</span> : null}
          <button type="button" className="icon-btn sheet-close" title="合上（Esc）" aria-label="合上纸面" onClick={finish}>
            ×
          </button>
        </header>

        {canEdit ? (
          <div className="sheet-mode-bar">
            <button
              type="button"
              className="text-btn"
              data-on={mode === "preview" ? "true" : undefined}
              onClick={() => setMode("preview")}
            >
              预览
            </button>
            <button
              type="button"
              className="text-btn"
              data-on={mode === "source" || mode === "split" ? "true" : undefined}
              onClick={() => setMode(isBlueprint ? "split" : "source")}
            >
              {isBlueprint ? "源码 + 预览" : "源码（等宽）"}
            </button>
            <span className="sheet-mode-note">
              {isBlueprint ? "左侧改源码，右侧实时过消毒再渲染" : "手写 Markdown，预览只作对照"}
            </span>
          </div>
        ) : null}

        <div className="sheet-body">
          {isPdf ? (
            <div className="sheet-pdf">
              {pdfState === "ready" && pdfUrl ? (
                <object className="sheet-pdf-object" data={pdfUrl} type="application/pdf" aria-label={file}>
                  <p className="sheet-pdf-fallback">
                    这个环境不内嵌 PDF：点顶栏「用系统默认阅读器打开」。
                  </p>
                </object>
              ) : (
                <p className="sheet-pdf-fallback">
                  {pdfState === "loading" ? "正在把这份 PDF 取回内存……" : pdfNote || "这份 PDF 暂时读不进来：点顶栏「用系统默认阅读器打开」。"}
                </p>
              )}
            </div>
          ) : isBlueprint ? (
            <div className="sheet-split" data-mode={mode === "preview" ? "preview" : "split"}>
              <textarea
                className="sheet-source shot-mono"
                value={draft}
                spellCheck={false}
                readOnly={!canEdit}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="蓝图 SVG 源码"
              />
              <div className="sheet-blueprint">
                <BlueprintPreview text={draft} />
              </div>
            </div>
          ) : isCodeDoc ? (
            <pre className="sheet-doc shot-mono">{draft || "（文件正文会在画布卡上先读一段）"}</pre>
          ) : (
            <div className="sheet-split" data-mode={mode === "preview" ? "preview" : mode}>
              <textarea
                className="sheet-source shot-mono"
                value={draft}
                spellCheck={false}
                readOnly={!canEdit}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="卡片正文（Markdown）"
              />
              <div className="sheet-preview">
                <MarkdownView text={draft} />
              </div>
            </div>
          )}

          {proposal ? (
            <ProposalDiff proposal={proposal} text={original} />
          ) : null}

          {historyOpen ? (
            <aside className="sheet-history" aria-label="版本历史">
              <div className="sheet-history-head">
                <span>已保存的版本</span>
                <button type="button" className="text-btn" onClick={() => setHistoryOpen(false)}>收起</button>
              </div>
              <ul className="sheet-history-list">
                {versions.map((version) => (
                  <li key={version} data-current={version === currentVersion ? "true" : undefined}>
                    <span className="sheet-history-ver">{version}</span>
                    {version === currentVersion ? (
                      <span className="sheet-history-now">当前</span>
                    ) : (
                      <button
                        type="button"
                        className="text-btn"
                        disabled={busy || !onRollback}
                        title="以新版本号写回这一版的内容，旧版整份留在侧车"
                        onClick={() => rollback(version)}
                      >
                        回退到这版
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="sheet-history-note">回退不覆盖历史：它先归档当前版，再以新版本号写回。</p>
            </aside>
          ) : null}
        </div>

        <footer className="sheet-foot">
          <span className="sheet-foot-note">
            {isPdf
              ? "PDF 只在内存里展开；合上就释放，不把文件挂在页面上。"
              : "Esc 或点纸面外合上：改动照常保存，背后画布的缩放与偏移一分不动。"}
          </span>
          {isPdf ? (
            <button type="button" className="text-btn primary" onClick={() => onOpenVaultFile(file)}>
              用系统默认阅读器打开
            </button>
          ) : null}
          {proposal ? (
            <>
              <button
                type="button"
                className="text-btn"
                disabled={busy}
                title="掀开这张硫酸纸：原卡一字不动"
                onClick={() => decide("reject")}
              >
                掀开
              </button>
              <button
                type="button"
                className="text-btn primary"
                disabled={busy}
                title="把修订印进原卡"
                onClick={() => decide("accept")}
              >
                印入
              </button>
            </>
          ) : null}
          <button type="button" className="text-btn primary" onClick={finish}>合上</button>
        </footer>
      </section>
    </div>
  ), document.body);
}

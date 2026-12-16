import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Handle, Position } from "@xyflow/react";
import { SIDES } from "./canvas-model.js";
import { useCanvasApi } from "./api.js";

const POS = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left };

const IMAGE_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const VIDEO_RE = /\.(mp4|webm|mov)$/i;
const PDF_RE = /\.pdf$/i;
const TEXT_RE = /\.(md|markdown|txt|sql|json|csv|py|js|mjs|jsx|ts|tsx|html|css|log|ya?ml)$/i;

function sizeLabel(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return "";
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MiB`;
  return `${(n / 1024).toFixed(1)} KiB`;
}

function extOf(file) {
  const hit = String(file || "").match(/\.([A-Za-z0-9]+)$/);
  return hit ? hit[1].toUpperCase() : "TXT";
}

/**
 * 媒体 / 文件节点：
 * 无白壳截图与短视频直接吃 dataUri；PDF 走极简纸面卡，点「纸面预览」才按需取数据；
 * 代码 / 数据 / 日志显示干净文件摘要，正文读不全就交给系统默认程序。
 */
export const MediaNode = memo(function MediaNode({ id, data }) {
  const api = useCanvasApi();
  const [src, setSrc] = useState("");
  const [note, setNote] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [preview, setPreview] = useState(false);
  const [previewNote, setPreviewNote] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);

  const file = String(data.file || "");
  const isPdf = PDF_RE.test(file);
  const isImage = IMAGE_RE.test(file);
  const isVideo = VIDEO_RE.test(file);
  const isText = !isPdf && !isImage && !isVideo && TEXT_RE.test(file);
  // 既不是图 / 视频，也不是纸面能读的文本：只给文件摘要，绝不让它卡在「正在取图」。
  const isOtherFile = !isPdf && !isImage && !isVideo && !isText;
  const caption = file.split("/").pop() || "未命名素材";

  useEffect(() => {
    let alive = true;
    setSrc("");
    setNote("");
    setExcerpt("");
    if (!file) {
      setNote("节点还没有文件");
      return () => { alive = false; };
    }
    // PDF 不预取：一屏十几份大文件同时转 base64 会拖住整块画布。
    if (isPdf) return () => { alive = false; };
    if (isOtherFile) {
      setNote("这类文件不在纸面内嵌范围：用系统打开");
      return () => { alive = false; };
    }
    api
      .readAsset(file)
      .then((res) => {
        if (!alive) return;
        if (isText) {
          if (res && res.kind === "text") {
            setExcerpt(String(res.text || "").split("\n").slice(0, 8).join("\n"));
          } else {
            setNote("正文读不到：可用系统打开");
          }
          return;
        }
        if (res && res.dataUri) setSrc(res.dataUri);
        else setNote("独立预览：读不到工作区文件");
      })
      .catch((err) => {
        if (!alive) return;
        setNote(`读取失败：${err && err.message ? err.message : err}`);
      });
    return () => { alive = false; };
  }, [file, isPdf, isText, isOtherFile, api]);

  // 纸面窗开着时 Esc 直接收起：捕获阶段拦下，不让画布快捷键抢。
  useEffect(() => {
    if (!preview) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      closePreview();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  /** PDF 走内存 Blob URL：base64 只在本次预览里活，收起时立刻释放，不把大串数据挂在 DOM 上。 */
  function dataUriToBlobUrl(dataUri) {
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

  const blobRef = useRef("");
  useEffect(() => () => {
    if (blobRef.current) URL.revokeObjectURL(blobRef.current);
    blobRef.current = "";
  }, []);

  function releaseSrc() {
    const current = blobRef.current;
    blobRef.current = "";
    if (current) URL.revokeObjectURL(current);
    setSrc("");
  }

  async function openPreview() {
    setPreview(true);
    setPreviewNote("");
    if (src) return;
    setPreviewLoading(true);
    try {
      const res = await api.readAsset(file);
      if (res && res.dataUri) {
        const url = dataUriToBlobUrl(res.dataUri);
        blobRef.current = url;
        setSrc(url);
      } else if (res && res.note) setPreviewNote(res.note);
      else setPreviewNote("当前环境不内嵌 PDF：点右上方「用系统默认阅读器打开」。");
    } catch (err) {
      setPreviewNote(`读取失败：${err && err.message ? err.message : err}`);
    } finally {
      setPreviewLoading(false);
    }
  }

  function closePreview() {
    setPreview(false);
    releaseSrc();
  }

  // 组件卸载时把还没释放的 Blob URL 收掉，防泄漏。
  useEffect(() => () => {
    setSrc((current) => {
      if (current && current.startsWith("blob:")) URL.revokeObjectURL(current);
      return "";
    });
  }, []);
  const handles = (
    <>
      {SIDES.map((side) => (
        <Handle key={`s-${side}`} id={`s-${side}`} type="source" position={POS[side]} isConnectable />
      ))}
      {SIDES.map((side) => (
        <Handle key={`t-${side}`} id={`t-${side}`} type="target" position={POS[side]} isConnectable />
      ))}
    </>
  );

  const pdfModal = preview && typeof document !== "undefined" ? createPortal((
    <div className="pdf-scrim" role="presentation" onClick={closePreview}>
      <div
        className="pdf-modal"
        role="dialog"
        aria-label={`${caption} 纸面预览`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="pdf-modal-head">
          <span className="pdf-badge">PDF</span>
          <span className="pdf-modal-name" title={file}>{caption}</span>
          <button type="button" className="text-btn" onClick={() => api.openVaultFile(file)}>用系统默认阅读器打开</button>
          <button type="button" className="icon-btn" title="关闭（Esc）" aria-label="关闭纸面预览" onClick={closePreview}>
            ×
          </button>
        </div>
        <div className="pdf-modal-body">
          {src ? (
            <object className="pdf-object" data={src} type="application/pdf" aria-label={caption}>
              <p className="pdf-fallback">当前环境不内嵌 PDF：点右上方「用系统默认阅读器打开」。</p>
            </object>
          ) : (
            <p className="pdf-fallback">
              {previewLoading ? "正在取 PDF 数据……" : (previewNote || "当前环境不内嵌 PDF：点右上方「用系统默认阅读器打开」。")}
            </p>
          )}
        </div>
        <div className="pdf-modal-foot">
          <span className="pdf-modal-note">纸面窗只作速看；翻页与批注请用系统阅读器。</span>
          <button type="button" className="text-btn primary" onClick={closePreview}>关闭</button>
        </div>
      </div>
    </div>
  ), document.body) : null;

  if (isPdf) {
    return (
      <div className="media-node pdf-node">
        {handles}
        <div className="pdf-card">
          <div className="pdf-card-head">
            <span className="pdf-badge">PDF</span>
            <span className="pdf-card-size">{sizeLabel(data.bytes) || "文档"}</span>
          </div>
          <div className="pdf-card-name" title={file}>{caption}</div>
          <div className="pdf-card-path" title={file}>{file}</div>
          <div className="pdf-card-acts">
            <button type="button" className="text-btn" title="在画布里速看前几页" onClick={openPreview}>纸面预览</button>
            <button
              type="button"
              className="text-btn"
              title="放到居中纸面里读；Esc 或点纸面外合上"
              onClick={() => api.openSheet(id)}
            >
              展开纸面
            </button>
            <button type="button" className="text-btn" title="交给本机默认阅读器" onClick={() => api.openVaultFile(file)}>系统打开</button>
          </div>
        </div>
        {pdfModal}
      </div>
    );
  }

  if (isText || isOtherFile) {
    return (
      <div
        className="media-node file-node"
        onDoubleClick={(event) => {
          event.stopPropagation();
          api.openSheet(id);
        }}
      >
        {handles}
        <div className="file-card">
          <div className="file-card-head">
            <span className="file-badge">{extOf(file)}</span>
            <span className="file-card-name" title={file}>{caption}</span>
            {sizeLabel(data.bytes) ? <span className="file-card-size">{sizeLabel(data.bytes)}</span> : null}
          </div>
          <pre className="file-card-body">{excerpt || note || "正在读文件……"}</pre>
          <div className="file-card-foot">
            <span className="file-card-path" title={file}>{file}</span>
            <button type="button" className="text-btn" title="放到居中纸面里通读全文" onClick={() => api.openSheet(id)}>展开纸面</button>
            <button type="button" className="text-btn" title="交给本机默认程序" onClick={() => api.openVaultFile(file)}>系统打开</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="media-node" data-empty={src ? "false" : "true"}>
      {handles}
      <div className="media-frame">
        {src && isVideo ? <video src={src} controls preload="metadata" /> : null}
        {src && !isVideo ? <img src={src} alt={caption} draggable={false} /> : null}
        {!src ? <div className="media-empty">{note || "正在取图……"}</div> : null}
      </div>
      <div className="media-caption" title={file}>{caption}</div>
    </div>
  );
});

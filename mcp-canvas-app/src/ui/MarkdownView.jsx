import { useMemo } from "react";
import { extractBlueprintSvg, sanitizeBlueprintSvg } from "../core/blueprint.js";

/**
 * 极简 Markdown 阅读器：只认标题、段落、项目符号、引用、代码块与三种行内标记。
 * 不接第三方解析器，也不拼 HTML 字符串；每一段都是 React 元素，天然没有注入面。
 */
function inline(text, keyPrefix) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter((part) => part !== "");
  return parts.map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={key}>{part.slice(1, -1)}</code>;
    }
    return <span key={key}>{part}</span>;
  });
}

export function MarkdownView({ text }) {
  const blocks = useMemo(() => {
    const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let paragraph = [];
    let code = null;
    let list = null;
    const flushParagraph = () => {
      if (!paragraph.length) return;
      out.push({ kind: "p", text: paragraph.join(" ") });
      paragraph = [];
    };
    const flushList = () => {
      if (!list) return;
      out.push({ kind: "ul", items: list });
      list = null;
    };
    for (const raw of lines) {
      const line = raw;
      if (/^\s*```/.test(line)) {
        flushParagraph();
        flushList();
        if (code) {
          out.push({ kind: "code", text: code.join("\n") });
          code = null;
        } else {
          code = [];
        }
        continue;
      }
      if (code) {
        code.push(line);
        continue;
      }
      const heading = line.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        flushParagraph();
        flushList();
        out.push({ kind: "h", level: heading[1].length, text: heading[2] });
        continue;
      }
      const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
      if (bullet) {
        flushParagraph();
        if (!list) list = [];
        list.push(bullet[1]);
        continue;
      }
      const quoted = line.match(/^\s*>\s?(.*)$/);
      if (quoted) {
        flushParagraph();
        flushList();
        out.push({ kind: "quote", text: quoted[1] });
        continue;
      }
      if (!line.trim()) {
        flushParagraph();
        flushList();
        continue;
      }
      flushList();
      paragraph.push(line.trim());
    }
    if (code) out.push({ kind: "code", text: code.join("\n") });
    flushParagraph();
    flushList();
    return out;
  }, [text]);

  if (!blocks.length) return <p className="md-empty">（还没有正文）</p>;

  return (
    <div className="md-view">
      {blocks.map((block, index) => {
        const key = `b-${index}`;
        if (block.kind === "h") {
          const Tag = block.level <= 2 ? "h3" : "h4";
          return <Tag key={key}>{inline(block.text, key)}</Tag>;
        }
        if (block.kind === "ul") {
          return (
            <ul key={key}>
              {block.items.map((item, i) => <li key={`${key}-${i}`}>{inline(item, `${key}-${i}`)}</li>)}
            </ul>
          );
        }
        if (block.kind === "code") {
          return <pre key={key} className="md-code">{block.text}</pre>;
        }
        if (block.kind === "quote") {
          return <blockquote key={key}>{inline(block.text, key)}</blockquote>;
        }
        return <p key={key}>{inline(block.text, key)}</p>;
      })}
    </div>
  );
}

/** 蓝图正文预览：先抽 <svg>，再过白名单消毒，最后才注入 DOM。 */
export function BlueprintPreview({ text }) {
  const markup = useMemo(
    () => sanitizeBlueprintSvg(extractBlueprintSvg(text) || text),
    [text],
  );
  if (!markup) return <p className="md-empty">这段正文里没有可渲染的矢量图。</p>;
  return (
    <div
      className="sheet-blueprint-preview"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

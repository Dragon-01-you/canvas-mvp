/**
 * 蓝图（原理蓝图）数据与消毒层。
 * 只做纯字符串处理：浏览器渲染前与 Node 测试共用，不碰 DOM、不读磁盘。
 * 白名单口径：只留真正画线、填色、排字的矢量标签；脚本、外框与事件属性一律剥除。
 */

/** 允许保留的 SVG（可缩放矢量图形）标签。 */
export const BLUEPRINT_TAGS = Object.freeze([
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
  "text", "tspan", "defs", "linearGradient", "radialGradient", "stop", "marker",
  "clipPath", "title",
]);

/** 允许保留的属性：几何、画笔、字体与内部引用。 */
export const BLUEPRINT_ATTRS = Object.freeze([
  "id", "class", "role", "aria-label", "aria-hidden", "focusable",
  "xmlns", "xmlns:xlink", "xml:space", "href", "xlink:href",
  "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
  "width", "height", "d", "points", "viewBox", "preserveAspectRatio",
  "fill", "fill-opacity", "fill-rule", "clip-rule",
  "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
  "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "stroke-miterlimit",
  "vector-effect", "paint-order",
  "opacity", "transform", "transform-origin", "color",
  "font-family", "font-size", "font-weight", "font-style", "font-variant",
  "letter-spacing", "word-spacing", "text-anchor", "dominant-baseline",
  "alignment-baseline", "baseline-shift", "text-decoration",
  "dx", "dy", "rotate", "textLength", "lengthAdjust", "pathLength",
  "offset", "stop-color", "stop-opacity",
  "gradientUnits", "gradientTransform", "spreadMethod", "fx", "fy",
  "markerWidth", "markerHeight", "refX", "refY", "orient", "markerUnits",
  "clipPathUnits",
]);

const TAG_SET = new Set(BLUEPRINT_TAGS.map((tag) => tag.toLowerCase()));
const ATTR_SET = new Set(BLUEPRINT_ATTRS.map((name) => name.toLowerCase()));
const LINK_ATTRS = new Set(["href", "xlink:href"]);

const TAG_RE = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:_-]*)((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)\s*>/g;
const ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** 从正文里取出第一段 <svg>…</svg>；没有就返回空串。 */
export function extractBlueprintSvg(text) {
  const match = String(text || "").match(/<svg[\s>][\s\S]*?<\/svg>/i);
  return match ? match[0] : "";
}

/** 统一判定：角色是无框媒体（frameless-media），且正文真的带 <svg。 */
export function isBlueprintNode(node, metaEntry) {
  if (!node || node.type !== "text") return false;
  if (!metaEntry || metaEntry.role !== "frameless-media") return false;
  return /<svg[\s>]/i.test(String(node.text || ""));
}

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 危险取值：脚本协议、HTML 数据地址，以及会外连的 url()。 */
function unsafeAttrValue(value) {
  const clean = String(value || "").replace(/[\u0000-\u001F\u007F]/g, "");
  const lower = clean.toLowerCase();
  if (lower.includes("javascript:")) return true;
  if (lower.includes("data:text/html")) return true;
  if (lower.includes("data:image/svg")) return true;
  if (/url\(\s*['"]?(?!#)/i.test(clean)) return true;
  return false;
}

/** 只保留白名单属性；带值的一律重新套双引号并转义，避免引号截断。 */
function safeAttrs(raw) {
  const out = [];
  const seen = new Set();
  let match;
  ATTR_RE.lastIndex = 0;
  while ((match = ATTR_RE.exec(raw))) {
    const name = match[1];
    const lower = name.toLowerCase();
    if (!ATTR_SET.has(lower) || lower.startsWith("on")) continue;
    if (seen.has(lower)) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (unsafeAttrValue(value)) continue;
    if (LINK_ATTRS.has(lower) && !/^\s*#/.test(value)) continue;
    seen.add(lower);
    out.push(` ${name}="${escapeAttr(value)}"`);
  }
  return out.join("");
}

/**
 * 蓝图消毒：输入正文或一段 <svg>，输出只含安全标签与安全属性的矢量图。
 * 不合法或没有成对 <svg> 时返回空串，调用方据此退回空态提示。
 */
export function sanitizeBlueprintSvg(markup) {
  const raw = String(markup || "");
  const source = (extractBlueprintSvg(raw) || raw)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[^>]*>/gi, "");
  if (!/<svg[\s>]/i.test(source)) return "";

  let out = "";
  let cursor = 0;
  let dropName = "";
  let dropDepth = 0;
  let seenSvg = false;
  const stack = [];
  let match;
  TAG_RE.lastIndex = 0;
  while ((match = TAG_RE.exec(source))) {
    if (!dropName) out += source.slice(cursor, match.index);
    cursor = TAG_RE.lastIndex;
    const closing = match[1] === "/";
    const name = match[2];
    const lower = name.toLowerCase();
    const selfClosing = match[4] === "/";

    if (dropName) {
      if (lower === dropName) {
        if (closing) dropDepth -= 1;
        else if (!selfClosing) dropDepth += 1;
        if (dropDepth <= 0) {
          dropName = "";
          dropDepth = 0;
        }
      }
      continue;
    }

    if (!TAG_SET.has(lower)) {
      // 未知标签连同整段内容一起丢掉；自闭合的只丢标签本身。
      if (!closing && !selfClosing) {
        dropName = lower;
        dropDepth = 1;
      }
      continue;
    }

    if (closing) {
      const index = stack.lastIndexOf(lower);
      if (index >= 0) {
        stack.length = index;
        out += `</${name}>`;
      }
      continue;
    }

    if (lower === "svg" && seenSvg) continue;
    out += `<${name}${safeAttrs(match[3])}${selfClosing ? "/>" : ">"}`;
    if (lower === "svg") seenSvg = true;
    if (!selfClosing) stack.push(lower);
  }
  if (!dropName) out += source.slice(cursor);

  return /<svg[\s>]/i.test(out) && /<\/svg>/i.test(out) ? out : "";
}

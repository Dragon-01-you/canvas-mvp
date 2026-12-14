/**
 * 画布数据协议层。
 * 职责：JSON Canvas 1.0 白名单清洗、双轨元数据校对、节点与连线的基础增删改。
 * 纯数据模块，Node 与浏览器共用，不碰 DOM 与文件系统。
 */

/** 官方节点键（JSON Canvas 1.0）。 */
export const STANDARD_NODE_KEYS = Object.freeze([
  "id", "type", "x", "y", "width", "height",
  "color", "text", "file", "subpath", "url", "label",
]);

/** 官方连线键（JSON Canvas 1.0）。 */
export const STANDARD_EDGE_KEYS = Object.freeze([
  "id", "fromNode", "fromSide", "toNode", "toSide",
  "fromEnd", "toEnd", "color", "label",
]);

export const NODE_TYPES = Object.freeze(["text", "file", "link", "group"]);
export const SIDES = Object.freeze(["top", "right", "bottom", "left"]);
export const ENDS = Object.freeze(["none", "arrow"]);
export const ROLES = Object.freeze([
  "card", "frameless-title", "frameless-media",
  "anchor", "decision", "fact", "evidence", "spine", "draft",
]);
export const ROUTES = Object.freeze(["ortho", "curve"]);

/** 三档写入权限：完全开放 / 智能保护（改旧卡须审批）/ 逐步拦截（每步先确认）。 */
export const PERMISSION_MODES = Object.freeze(["open", "smart_guard", "step_intercept"]);

/** 前沿决策四态：已拍板锁定 / 当前待定 / 前置未满足受阻 / 已否决。 */
export const FRONTIER_STATUSES = Object.freeze(["locked", "frontier", "blocked", "rejected"]);

/** 折叠强度：展开在主视野 / 半折收进抽屉。 */
export const ARCHIVE_TIERS = Object.freeze(["open", "half"]);

/** 连线语义：因果、推导、支撑、反驳、待定、来源。 */
export const EDGE_SEMANTICS = Object.freeze(["cause", "derive", "support", "contradict", "pending", "source"]);

/** 线型强度：实线、虚线、点线。 */
export const EDGE_STRENGTHS = Object.freeze(["solid", "dashed", "dotted"]);

/** 扩展元数据版本号。版本 1 的老文件读进来后一律平滑补成 2。 */
export const META_VERSION = 2;

const HEX = "0123456789abcdef";

/** 生成 16 位十六进制 ID（8 字节随机数）。 */
export function newId() {
  const buf = new Uint8Array(8);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(buf);
  else for (let i = 0; i < buf.length; i += 1) buf[i] = Math.floor(Math.random() * 256);
  let out = "";
  for (const b of buf) out += HEX[b >> 4] + HEX[b & 15];
  return out;
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function str(value) {
  return typeof value === "string" ? value : "";
}

/** 把任意对象收拢为合法的官方节点；结构不成立时返回 null。 */
export function normalizeNode(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!NODE_TYPES.includes(raw.type)) return null;
  const type = raw.type;
  const node = {
    id: str(raw.id) || newId(),
    type,
    x: num(raw.x, 0),
    y: num(raw.y, 0),
    width: Math.max(1, num(raw.width, type === "group" ? 560 : 360)),
    height: Math.max(1, num(raw.height, type === "group" ? 420 : 200)),
  };
  if (str(raw.color)) node.color = str(raw.color);
  if (type === "text") node.text = str(raw.text);
  if (type === "file") {
    node.file = str(raw.file);
    if (str(raw.subpath)) node.subpath = str(raw.subpath);
  }
  if (type === "link") node.url = str(raw.url);
  if (type === "group") node.label = str(raw.label);
  return node;
}

/** 把任意对象收拢为合法的官方连线；端点缺失时返回 null。 */
export function normalizeEdge(raw, nodeIds) {
  if (!raw || typeof raw !== "object") return null;
  const fromNode = str(raw.fromNode);
  const toNode = str(raw.toNode);
  if (!fromNode || !toNode) return null;
  if (nodeIds && (!nodeIds.has(fromNode) || !nodeIds.has(toNode))) return null;
  const edge = { id: str(raw.id) || newId(), fromNode, toNode };
  if (SIDES.includes(raw.fromSide)) edge.fromSide = raw.fromSide;
  if (SIDES.includes(raw.toSide)) edge.toSide = raw.toSide;
  if (ENDS.includes(raw.fromEnd)) edge.fromEnd = raw.fromEnd;
  if (ENDS.includes(raw.toEnd)) edge.toEnd = raw.toEnd;
  if (str(raw.color)) edge.color = str(raw.color);
  if (str(raw.label)) edge.label = str(raw.label);
  return edge;
}

/**
 * 只保留 JSON Canvas 1.0 官方键，剔除一切自定义字段。
 * 保证原生 Obsidian 打开与保存不报警告、不吞样式。
 */
export function cleanStandardCanvas(canvasObj) {
  const src = canvasObj && typeof canvasObj === "object" ? canvasObj : {};
  const nodes = [];
  const ids = new Set();
  for (const raw of Array.isArray(src.nodes) ? src.nodes : []) {
    const node = normalizeNode(raw);
    if (!node || ids.has(node.id)) continue;
    ids.add(node.id);
    nodes.push(node);
  }
  const edges = [];
  const edgeIds = new Set();
  for (const raw of Array.isArray(src.edges) ? src.edges : []) {
    const edge = normalizeEdge(raw, ids);
    if (!edge) continue;
    if (edgeIds.has(edge.id)) edge.id = newId();
    edgeIds.add(edge.id);
    edges.push(edge);
  }
  return { nodes, edges };
}

/** 空的扩展元数据结构（版本 2）。 */
export function createEmptyMeta() {
  return {
    version: META_VERSION,
    permissionMode: "smart_guard",
    nodesMeta: {},
    edgesMeta: {},
    proposals: [],
    annotations: [],
  };
}

function normalizeAnnotation(raw) {
  if (!raw || typeof raw !== "object") return null;
  const points = (Array.isArray(raw.points) ? raw.points : [])
    .filter((p) => Array.isArray(p) && p.length >= 2)
    .map((p) => [num(p[0], 0), num(p[1], 0)]);
  if (points.length < 2) return null;
  return {
    id: str(raw.id) || newId(),
    color: str(raw.color) || "#E8540F",
    width: Math.min(24, Math.max(1, num(raw.width, 2))),
    opacity: Math.min(1, Math.max(0.05, num(raw.opacity, 1))),
    points,
  };
}

function normalizeOrigin(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = str(raw.kind) || "ai";
  return { kind, ref: str(raw.ref) };
}

/** 单条待审提案：只活在校验后仍存在目标节点的那些条目。 */
function normalizeProposal(raw, nodeIds, usedIds) {
  if (!raw || typeof raw !== "object") return null;
  const targetNodeId = str(raw.targetNodeId);
  if (!targetNodeId || !nodeIds.has(targetNodeId)) return null;
  let id = str(raw.id) || newId();
  while (usedIds.has(id)) id = newId();
  usedIds.add(id);
  return {
    id,
    targetNodeId,
    kind: str(raw.kind) || "rewrite",
    summary: str(raw.summary),
    beforeText: str(raw.beforeText),
    afterText: str(raw.afterText),
    createdAt: str(raw.createdAt) || new Date().toISOString(),
    origin: normalizeOrigin(raw.origin) || { kind: "ai", ref: "" },
  };
}

function nodeMetaEntry(node, raw, idSet) {
  const entry = {};
  // 分组框不带视觉角色，只有明确声明时才记，避免元数据里堆无用字段。
  if (node.type !== "group" || ROLES.includes(raw.role)) {
    entry.role = ROLES.includes(raw.role) ? raw.role : "card";
  }
  if (raw.isFocus === true) entry.isFocus = true;
  if (FRONTIER_STATUSES.includes(raw.frontierStatus)) entry.frontierStatus = raw.frontierStatus;
  if (str(raw.frontierId)) entry.frontierId = str(raw.frontierId);
  if (Array.isArray(raw.dependsOn)) {
    const deps = raw.dependsOn.filter((id) => typeof id === "string" && idSet.has(id));
    if (deps.length) entry.dependsOn = deps;
  }
  if (typeof raw.recommended === "boolean") entry.recommended = raw.recommended;
  // 决策代价一句话：跟推荐选项配对出现，卡片上直接给人看要付出什么。
  const cost = str(raw.cost).replace(/\s+/g, " ").trim();
  if (cost) entry.cost = cost.length > 120 ? `${cost.slice(0, 120)}…` : cost;
  if (typeof raw.foldedGroupId === "string" && idSet.has(raw.foldedGroupId)) {
    entry.foldedGroupId = raw.foldedGroupId;
  }
  if (ARCHIVE_TIERS.includes(raw.archiveTier)) entry.archiveTier = raw.archiveTier;
  const origin = normalizeOrigin(raw.origin);
  if (origin) entry.origin = origin;
  if (typeof raw.locked === "boolean") entry.locked = raw.locked;
  if (str(raw.verifiedAt)) entry.verifiedAt = str(raw.verifiedAt);
  if (typeof raw.stale === "boolean") entry.stale = raw.stale;
  return entry;
}

function edgeMetaEntry(raw) {
  const entry = { route: ROUTES.includes(raw.route) ? raw.route : "ortho" };
  if (EDGE_SEMANTICS.includes(raw.semantic)) entry.semantic = raw.semantic;
  if (EDGE_STRENGTHS.includes(raw.strength)) entry.strength = raw.strength;
  return entry;
}

/**
 * 校对扩展元数据：清掉已不在画布内的孤立节点/连线 ID，补全默认结构。
 * 版本 1 的老文件读进来后原样接住旧字段，再补成版本 2，不丢任何人的手写状态。
 * 每次加载与保存前都跑一次，保证样式与内容始终对齐。
 */
export function reconcileMeta(canvasObj, metaObj) {
  const canvas = cleanStandardCanvas(canvasObj);
  const src = metaObj && typeof metaObj === "object" ? metaObj : {};
  const rawNodes = src.nodesMeta && typeof src.nodesMeta === "object" ? src.nodesMeta : {};
  const rawEdges = src.edgesMeta && typeof src.edgesMeta === "object" ? src.edgesMeta : {};
  const idSet = new Set(canvas.nodes.map((n) => n.id));

  const nodesMeta = {};
  for (const node of canvas.nodes) {
    const raw = rawNodes[node.id];
    if (!raw || typeof raw !== "object") continue;
    nodesMeta[node.id] = nodeMetaEntry(node, raw, idSet);
  }

  const edgesMeta = {};
  for (const edge of canvas.edges) {
    const raw = rawEdges[edge.id];
    if (!raw || typeof raw !== "object") continue;
    edgesMeta[edge.id] = edgeMetaEntry(raw);
  }

  const usedProposalIds = new Set();
  const proposals = (Array.isArray(src.proposals) ? src.proposals : [])
    .map((raw) => normalizeProposal(raw, idSet, usedProposalIds))
    .filter(Boolean);

  const annotations = (Array.isArray(src.annotations) ? src.annotations : [])
    .map(normalizeAnnotation)
    .filter(Boolean);

  const permissionMode = PERMISSION_MODES.includes(src.permissionMode) ? src.permissionMode : "smart_guard";

  const out = { version: META_VERSION, permissionMode, nodesMeta, edgesMeta, proposals, annotations };
  // 收口痕迹只在真填过时才带出来：空白画布不凭空多两个字段。
  if (str(src.verifiedAt)) out.verifiedAt = str(src.verifiedAt);
  if (str(src.knowledgeCardPath)) out.knowledgeCardPath = str(src.knowledgeCardPath);
  return out;
}

export function getNode(canvasObj, id) {
  return (canvasObj.nodes || []).find((n) => n.id === id) || null;
}

export function getEdge(canvasObj, id) {
  return (canvasObj.edges || []).find((e) => e.id === id) || null;
}

/** 按 ID 合并更新节点；未提供的字段保持原值。 */
export function upsertNode(canvasObj, patch) {
  if (!canvasObj.nodes) canvasObj.nodes = [];
  const id = str(patch && patch.id);
  const index = id ? canvasObj.nodes.findIndex((n) => n.id === id) : -1;
  const merged = { ...(index >= 0 ? canvasObj.nodes[index] : {}), ...(patch || {}) };
  if (!merged.id) merged.id = newId();
  const node = normalizeNode(merged);
  if (!node) throw new Error("节点结构不合法：type 必须是 text/file/link/group");
  if (index >= 0) canvasObj.nodes[index] = node;
  else canvasObj.nodes.push(node);
  return node;
}

export function upsertEdge(canvasObj, patch) {
  if (!canvasObj.edges) canvasObj.edges = [];
  const ids = new Set((canvasObj.nodes || []).map((n) => n.id));
  const id = str(patch && patch.id);
  const index = id ? canvasObj.edges.findIndex((e) => e.id === id) : -1;
  const merged = { ...(index >= 0 ? canvasObj.edges[index] : {}), ...(patch || {}) };
  if (!merged.id) merged.id = newId();
  const edge = normalizeEdge(merged, ids);
  if (!edge) throw new Error("连线结构不合法：两端节点必须存在");
  if (index >= 0) canvasObj.edges[index] = edge;
  else canvasObj.edges.push(edge);
  return edge;
}

/** 删除节点并连带删除挂在它上面的连线。 */
export function removeNodes(canvasObj, ids) {
  const drop = new Set((ids || []).filter(Boolean));
  if (!drop.size) return { removedNodes: [], removedEdges: [] };
  const removedNodes = (canvasObj.nodes || []).filter((n) => drop.has(n.id)).map((n) => n.id);
  canvasObj.nodes = (canvasObj.nodes || []).filter((n) => !drop.has(n.id));
  const removedEdges = [];
  canvasObj.edges = (canvasObj.edges || []).filter((e) => {
    if (drop.has(e.fromNode) || drop.has(e.toNode)) {
      removedEdges.push(e.id);
      return false;
    }
    return true;
  });
  return { removedNodes, removedEdges };
}

export function removeEdges(canvasObj, ids) {
  const drop = new Set((ids || []).filter(Boolean));
  const removedEdges = (canvasObj.edges || []).filter((e) => drop.has(e.id)).map((e) => e.id);
  canvasObj.edges = (canvasObj.edges || []).filter((e) => !drop.has(e.id));
  return { removedEdges };
}

// —— 常用节点工厂 ——

export function createTextNode(opts = {}) {
  return normalizeNode({
    type: "text",
    x: num(opts.x, 0),
    y: num(opts.y, 0),
    width: Math.max(120, num(opts.width, 360)),
    height: Math.max(80, num(opts.height, 200)),
    text: str(opts.text),
    color: opts.color,
    id: opts.id,
  });
}

export function createGroupNode(opts = {}) {
  return normalizeNode({
    type: "group",
    x: num(opts.x, 0),
    y: num(opts.y, 0),
    width: Math.max(200, num(opts.width, 620)),
    height: Math.max(200, num(opts.height, 640)),
    label: str(opts.label),
    color: opts.color,
    id: opts.id,
  });
}

export function createFileNode(opts = {}) {
  return normalizeNode({
    type: "file",
    x: num(opts.x, 0),
    y: num(opts.y, 0),
    width: Math.max(80, num(opts.width, 360)),
    height: Math.max(60, num(opts.height, 260)),
    file: str(opts.file),
    subpath: opts.subpath,
    id: opts.id,
  });
}

export function createEdge(opts = {}) {
  return normalizeEdge({
    id: opts.id,
    fromNode: opts.fromNode,
    toNode: opts.toNode,
    fromSide: opts.fromSide,
    toSide: opts.toSide,
    fromEnd: opts.fromEnd,
    toEnd: opts.toEnd,
    color: opts.color,
    label: str(opts.label),
  });
}

/** 中心点是否落在矩形内。 */
export function centerInside(node, rect) {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  return cx >= rect.x && cx <= rect.x + rect.width && cy >= rect.y && cy <= rect.y + rect.height;
}

/** 取某分组框内的非分组节点。 */
export function nodesInGroup(canvasObj, groupId) {
  const group = getNode(canvasObj, groupId);
  if (!group || group.type !== "group") return [];
  return (canvasObj.nodes || []).filter((n) => n.type !== "group" && centerInside(n, group));
}

/** 矩形框选的节点（按中心点判定），可排除分组。 */
export function nodesInRect(canvasObj, rect, { includeGroups = false } = {}) {
  return (canvasObj.nodes || []).filter((n) => {
    if (!includeGroups && n.type === "group") return false;
    return centerInside(n, rect);
  });
}

/** 全部节点的外接矩形。 */
export function canvasBounds(canvasObj) {
  const nodes = canvasObj.nodes || [];
  if (!nodes.length) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** FNV-1a 32 位哈希，用于侦探比对节点内容是否变过。 */
export function hashText(input) {
  let h = 0x811c9dc5;
  const s = String(input ?? "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** 画布概况，服务端与界面共用。 */
export function makeSummary(canvasObj) {
  const nodes = canvasObj.nodes || [];
  const edges = canvasObj.edges || [];
  const groups = nodes.filter((n) => n.type === "group");
  const texts = nodes.filter((n) => n.type === "text");
  const files = nodes.filter((n) => n.type === "file");
  const chars = texts.reduce((sum, n) => sum + (n.text || "").length, 0);
  return {
    nodeCount: nodes.length,
    edgeCount: edges.length,
    groupCount: groups.length,
    textCount: texts.length,
    fileCount: files.length,
    totalChars: chars,
    cards: nodes.length - groups.length,
  };
}

/** 安全解析 .canvas 文本。 */
export function parseCanvas(text) {
  if (!text || !String(text).trim()) return { nodes: [], edges: [] };
  const data = JSON.parse(String(text));
  return cleanStandardCanvas(data);
}

/**
 * 知识卡 Markdown：三栏内容原样保留，只在外面套 YAML 头与三个手写章节。
 * JSON 双引号字符串本身就是合法 YAML 标量，标题里有引号或冒号也不用另写转义。
 */
export function buildKnowledgeCardMarkdown({
  title = "",
  sourceCanvas = "",
  archivedAt = "",
  whatSolved = "",
  howTo = "",
  boundary = "",
} = {}) {
  const head = String(title).replace(/\s+/g, " ").trim();
  const body = (value) => String(value ?? "").trim();
  return [
    "---",
    `title: ${JSON.stringify(head)}`,
    `sourceCanvas: ${JSON.stringify(String(sourceCanvas || ""))}`,
    `archivedAt: ${JSON.stringify(String(archivedAt || ""))}`,
    "author: \"human\"",
    "---",
    "",
    `# ${head}`,
    "",
    "## 解决什么",
    "",
    body(whatSolved),
    "",
    "## 怎么做",
    "",
    body(howTo),
    "",
    "## 适用边界",
    "",
    body(boundary),
    "",
  ].join("\n");
}

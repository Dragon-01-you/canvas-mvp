/**
 * 排版与几何层：8px 吸附、六分区母版、等距排齐、折线与轻弧线路由。
 * 只做坐标计算，不碰 DOM 与磁盘。
 */

import {
  canvasBounds,
  nodesInGroup,
  createTextNode,
  createGroupNode,
  createEdge,
  createEmptyMeta,
  makeSummary,
} from "./canvas-store.js";

const GRID = 8;
const ZONE_COLOR = "#A49E96";
const ACCENT = "#E8540F";

/** 新建画布的唯一默认起手：偏左上方一张问题锚点卡。 */
export const ANCHOR_SEED = Object.freeze({ x: 80, y: 80, width: 380, height: 180 });

const SLOT_GAP = 24;
const SLOT_PAD = 16;
const SLOT_TRIES = 80;

/** 8px 网格吸附；按住 Alt 时由调用方传 true 直接放行。 */
export function snap8(val, disabled = false) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  if (disabled) return Math.round(n);
  return Math.round(n / GRID) * GRID;
}

/** 六分区母版的相对坐标（与实战测试画布一致）。 */
const ZONE_LAYOUT = [
  { zone: "g0", label: "G0｜导航与边界（Start here）", x: 0, y: 0, width: 3280, height: 150 },
  { zone: "z1", label: "区 1｜问题与事实", x: 0, y: 190, width: 620, height: 1220 },
  { zone: "z2", label: "区 2｜诊断与切口", x: 660, y: 190, width: 620, height: 1220 },
  { zone: "z3", label: "区 3｜推演骨架", x: 1320, y: 190, width: 760, height: 1220 },
  { zone: "z4", label: "区 4｜产出与行动", x: 2120, y: 190, width: 560, height: 1220 },
  { zone: "z5", label: "区 5｜沉淀与批注", x: 2720, y: 190, width: 560, height: 1220 },
];

const STARTER_CARDS = [
  {
    zone: "g0", x: 20, y: 25, width: 360, height: 100, color: ACCENT,
    text: "### Start here\n\n**一句话目标**：把____这件事，推进到能判断、能行动的下一步。\n\n**本期不做**：____。",
  },
  {
    zone: "z1", x: 20, y: 220, width: 580, height: 240,
    text: "### 事实 01\n\n- 谁在什么场景卡住：\n- 他原话怎么说：\n- 现在用什么替代：\n\n来源：",
  },
  {
    zone: "z2", x: 680, y: 220, width: 580, height: 240,
    text: "### 切口 01\n\n- 真正的矛盾：\n- 为什么现在必须解决：\n- 先不做什么：",
  },
  {
    zone: "z3", x: 1340, y: 220, width: 720, height: 260,
    text: "### 第 1 步判断\n\n- 因为：\n- 所以：\n- 反例/边界：\n\n→ 下一步：",
  },
  {
    zone: "z4", x: 2140, y: 220, width: 520, height: 240,
    text: "### 产出 01\n\n- 给谁看/给谁用：\n- 最小可交付：\n- 验收标准：",
  },
  {
    zone: "z5", x: 2740, y: 220, width: 520, height: 260,
    text: "### 候选资产卡 01\n\n- 一句话结论：\n- 适用边界：\n- 反例：\n- 关联：\n\n（由本人改写签署后入库）",
  },
  {
    zone: "z5", x: 2740, y: 520, width: 520, height: 200,
    text: "### 人类批注\n\n- 哪一句不像我会说的话：\n- 下次追问：",
  },
];

const STARTER_LINKS = [
  ["开始", "事实", "定义问题"],
  ["事实", "切口", "收束切口"],
  ["切口", "判断", "推出假设"],
  ["判断", "产出", "形成产出"],
  ["产出", "候选", "沉淀候选"],
  ["候选", "批注", "交给人改"],
];

function starterKey(text) {
  if (text.startsWith("### Start here")) return "开始";
  if (text.startsWith("### 事实")) return "事实";
  if (text.startsWith("### 切口")) return "切口";
  if (text.startsWith("### 第 1 步判断")) return "判断";
  if (text.startsWith("### 产出")) return "产出";
  if (text.startsWith("### 候选资产卡")) return "候选";
  if (text.startsWith("### 人类批注")) return "批注";
  return "";
}

/**
 * 生成六分区母版。
 * 画布已有内容时整体右移避让，绝不压在旧卡上。
 */
export function buildSixZoneTemplate(canvasObj) {
  const existing = canvasObj && Array.isArray(canvasObj.nodes) ? canvasObj.nodes : [];
  const bounds = canvasBounds({ nodes: existing });
  const offsetX = existing.length ? bounds.x + bounds.width + 200 : 0;
  const offsetY = existing.length ? bounds.y : 0;

  const byKey = new Map();
  const nodes = [];
  for (const spec of ZONE_LAYOUT) {
    nodes.push(createGroupNode({
      x: spec.x + offsetX,
      y: spec.y + offsetY,
      width: spec.width,
      height: spec.height,
      label: spec.label,
      color: ZONE_COLOR,
    }));
  }
  for (const card of STARTER_CARDS) {
    const node = createTextNode({
      x: card.x + offsetX,
      y: card.y + offsetY,
      width: card.width,
      height: card.height,
      text: card.text,
      color: card.color,
    });
    byKey.set(starterKey(card.text), node.id);
    nodes.push(node);
  }

  const edges = [];
  for (const [from, to, label] of STARTER_LINKS) {
    const fromNode = byKey.get(from);
    const toNode = byKey.get(to);
    if (!fromNode || !toNode) continue;
    edges.push(createEdge({
      fromNode, toNode,
      fromSide: from === "开始" || from === "候选" ? "bottom" : "right",
      toSide: to === "批注" ? "top" : to === "事实" ? "top" : "left",
      toEnd: "arrow",
      label,
    }));
  }

  const nodesMeta = {};
  for (const node of nodes) {
    if (node.type !== "group") nodesMeta[node.id] = { role: "card" };
  }
  const edgesMeta = {};
  for (const edge of edges) edgesMeta[edge.id] = { route: "ortho" };

  return {
    nodes,
    edges,
    meta: { ...createEmptyMeta(), nodesMeta, edgesMeta },
    offset: { x: offsetX, y: offsetY },
    summary: makeSummary({ nodes, edges }),
  };
}

function seedTitle(title) {
  const text = String(title ?? "").replace(/\s+/g, " ").trim();
  return text || "这张画布要解决什么问题？";
}

function seedCriteria(criteria) {
  const list = Array.isArray(criteria) ? criteria : criteria ? [criteria] : [];
  return list.map((item) => String(item ?? "").trim()).filter(Boolean);
}

/**
 * 新建画布的单锚点起手：只出 1 张问题锚点卡，绝不默认铺六分区。
 * 六分区母版降级为空白处手动调用的 buildSixZoneTemplate。
 */
export function buildAnchorSeed(title, criteria) {
  const lines = [`### ${seedTitle(title)}`, ""];
  const items = seedCriteria(criteria);
  if (items.length) {
    lines.push("判定通过的条件：");
    for (const item of items) lines.push(`- ${item}`);
  } else {
    lines.push("- 现在卡住的具体现象：");
    lines.push("- 做到什么程度算解决：");
  }
  const node = createTextNode({
    x: ANCHOR_SEED.x,
    y: ANCHOR_SEED.y,
    width: ANCHOR_SEED.width,
    height: ANCHOR_SEED.height,
    text: lines.join("\n"),
    color: ACCENT,
  });
  const meta = createEmptyMeta();
  meta.nodesMeta[node.id] = { role: "anchor", locked: false, archiveTier: "open" };
  return {
    nodes: [node],
    edges: [],
    meta,
    summary: makeSummary({ nodes: [node], edges: [] }),
  };
}

function overlapsPlaced(nodes, x, y, width, height) {
  return nodes.some((n) => !(
    x + width + SLOT_PAD <= n.x
    || n.x + n.width + SLOT_PAD <= x
    || y + height + SLOT_PAD <= n.y
    || n.y + n.height + SLOT_PAD <= y
  ));
}

/**
 * 外部无坐标编排的相对槽位：给一个锚点与方位，算出 8px 网格上不压现有节点的落点。
 * 只读现有坐标，绝不挪动任何已存在的节点。
 * direction：right（右侧同排）/ below（正下方）/ mirror（右下照镜对角）/ drawer（左下抽屉区）。
 */
export function placeRelativeSlot(canvasObj, slotSpec = {}) {
  const nodes = canvasObj && Array.isArray(canvasObj.nodes) ? canvasObj.nodes : [];
  const width = Math.max(120, Number(slotSpec.width) || 360);
  const height = Math.max(80, Number(slotSpec.height) || 200);
  const direction = ["right", "below", "mirror", "drawer"].includes(slotSpec.direction)
    ? slotSpec.direction
    : "right";

  if (!nodes.length) {
    const seedY = direction === "drawer" ? ANCHOR_SEED.y + ANCHOR_SEED.height + SLOT_GAP * 2 : ANCHOR_SEED.y;
    return { x: snap8(ANCHOR_SEED.x), y: snap8(seedY) };
  }

  const bounds = canvasBounds({ nodes });
  const anchor = slotSpec.anchorId ? nodes.find((n) => n.id === slotSpec.anchorId) : null;
  if (slotSpec.anchorId && !anchor) throw new Error(`找不到锚点节点：${slotSpec.anchorId}`);
  const base = anchor || { x: bounds.x, y: bounds.y, width: 0, height: 0 };

  let startX;
  let startY;
  if (direction === "right") {
    startX = base.x + base.width + SLOT_GAP;
    startY = base.y;
  } else if (direction === "below") {
    startX = base.x;
    startY = base.y + base.height + SLOT_GAP;
  } else if (direction === "mirror") {
    startX = base.x + base.width + SLOT_GAP;
    startY = base.y + base.height + SLOT_GAP;
  } else {
    startX = bounds.x;
    startY = bounds.y + bounds.height + SLOT_GAP * 2;
  }

  for (let i = 0; i < SLOT_TRIES; i += 1) {
    const x = snap8(startX);
    const y = snap8(startY + i * (height + SLOT_GAP));
    if (!overlapsPlaced(nodes, x, y, width, height)) return { x, y };
  }
  return { x: snap8(startX), y: snap8(startY) };
}

/**
 * 一键等距排齐：把分组内的卡片按单列/双列整齐排布，并适度撑开分组高度。
 */
export function alignGroupGrid(canvasObj, groupId) {
  const group = (canvasObj.nodes || []).find((n) => n.id === groupId);
  if (!group || group.type !== "group") throw new Error("找不到该分组画框");
  const children = nodesInGroup(canvasObj, groupId);
  if (!children.length) return { groupId, moved: [], group };

  const pad = 20;
  const gap = 20;
  const columns = children.length > 6 ? 2 : 1;
  const colWidth = Math.floor((group.width - pad * 2 - gap * (columns - 1)) / columns);
  const ordered = [...children].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const rowHeights = [];
  const moved = [];

  ordered.forEach((node, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const x = snap8(group.x + pad + col * (colWidth + gap));
    let y;
    if (row === 0) y = snap8(group.y + pad + 40);
    else {
      const prevRow = rowHeights[row - 1];
      y = snap8(prevRow.bottom + gap);
    }
    node.x = x;
    node.y = y;
    node.width = colWidth;
    const prevBottom = rowHeights[row] ? rowHeights[row].bottom : 0;
    rowHeights[row] = { bottom: Math.max(prevBottom, y + node.height) };
    moved.push({ id: node.id, x, y, width: node.width });
  });

  const contentBottom = Math.max(...rowHeights.map((r) => r.bottom)) + pad;
  group.height = Math.max(group.height, snap8(contentBottom - group.y));
  return { groupId, moved, group };
}

function portPoint(node, side) {
  switch (side) {
    case "left": return { x: node.x, y: node.y + node.height / 2, dir: { x: -1, y: 0 } };
    case "right": return { x: node.x + node.width, y: node.y + node.height / 2, dir: { x: 1, y: 0 } };
    case "top": return { x: node.x + node.width / 2, y: node.y, dir: { x: 0, y: -1 } };
    default: return { x: node.x + node.width / 2, y: node.y + node.height, dir: { x: 0, y: 1 } };
  }
}

function roundedPath(points, radius = 18) {
  if (points.length < 2) return "";
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r < 1) {
      d += ` L ${cur.x} ${cur.y}`;
      continue;
    }
    const a = { x: cur.x - ((cur.x - prev.x) / inLen) * r, y: cur.y - ((cur.y - prev.y) / inLen) * r };
    const b = { x: cur.x + ((next.x - cur.x) / outLen) * r, y: cur.y + ((next.y - cur.y) / outLen) * r };
    d += ` L ${a.x} ${a.y} Q ${cur.x} ${cur.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function polylineMid(points) {
  const segs = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    segs.push({ a: points[i - 1], b: points[i], len });
    total += len;
  }
  let acc = 0;
  for (const seg of segs) {
    if (acc + seg.len >= total / 2) {
      const t = seg.len === 0 ? 0 : (total / 2 - acc) / seg.len;
      return { x: seg.a.x + (seg.b.x - seg.a.x) * t, y: seg.a.y + (seg.b.y - seg.a.y) * t };
    }
    acc += seg.len;
  }
  return points[0];
}

/**
 * 连线几何。
 * routeMode = "ortho"：圆角直角折线（主干、因果步骤）
 * routeMode = "curve"：低曲率三次贝塞尔（跨区联想、反例、回头修正）
 */
export function computeEdgeGeometry(fromNode, fromSide, toNode, toSide, routeMode = "ortho") {
  const start = portPoint(fromNode, fromSide || "right");
  const end = portPoint(toNode, toSide || "left");
  const horizontalStart = start.dir.x !== 0;
  const horizontalEnd = end.dir.x !== 0;

  if (routeMode === "curve") {
    const dist = Math.hypot(end.x - start.x, end.y - start.y);
    const k = Math.max(48, Math.min(220, dist * 0.42));
    const c1 = { x: start.x + start.dir.x * k, y: start.y + start.dir.y * k };
    const c2 = { x: end.x + end.dir.x * k, y: end.y + end.dir.y * k };
    const path = `M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
    const t = 0.5;
    const mt = 0.5;
    const labelX = mt ** 3 * start.x + 3 * mt ** 2 * t * c1.x + 3 * mt * t ** 2 * c2.x + t ** 3 * end.x;
    const labelY = mt ** 3 * start.y + 3 * mt ** 2 * t * c1.y + 3 * mt * t ** 2 * c2.y + t ** 3 * end.y;
    return { path, labelX, labelY, start: { x: start.x, y: start.y }, end: { x: end.x, y: end.y }, route: "curve" };
  }

  let points;
  if (horizontalStart && horizontalEnd) {
    const midX = (start.x + end.x) / 2;
    points = [{ x: start.x, y: start.y }, { x: midX, y: start.y }, { x: midX, y: end.y }, { x: end.x, y: end.y }];
  } else if (!horizontalStart && !horizontalEnd) {
    const midY = (start.y + end.y) / 2;
    points = [{ x: start.x, y: start.y }, { x: start.x, y: midY }, { x: end.x, y: midY }, { x: end.x, y: end.y }];
  } else if (horizontalStart) {
    points = [{ x: start.x, y: start.y }, { x: end.x, y: start.y }, { x: end.x, y: end.y }];
  } else {
    points = [{ x: start.x, y: start.y }, { x: start.x, y: end.y }, { x: end.x, y: end.y }];
  }
  const mid = polylineMid(points);
  return {
    path: roundedPath(points, 18),
    labelX: mid.x,
    labelY: mid.y,
    start: { x: start.x, y: start.y },
    end: { x: end.x, y: end.y },
    route: "ortho",
  };
}

/** 依相对位置自动挑出入口边。 */
export function autoSides(fromNode, toNode) {
  const ax = fromNode.x + fromNode.width / 2;
  const ay = fromNode.y + fromNode.height / 2;
  const bx = toNode.x + toNode.width / 2;
  const by = toNode.y + toNode.height / 2;
  if (Math.abs(bx - ax) >= Math.abs(by - ay)) {
    return bx >= ax ? { fromSide: "right", toSide: "left" } : { fromSide: "left", toSide: "right" };
  }
  return by >= ay ? { fromSide: "bottom", toSide: "top" } : { fromSide: "top", toSide: "bottom" };
}

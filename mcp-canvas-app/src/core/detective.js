/**
 * 暗线只读侦探。
 * 100% 只读：输入一张画布，输出四指标快照、红线提醒与最多 3 条带原文的追问。
 * 不写盘、不改数据，日志由服务端另行追加。
 */

import { hashText, centerInside } from "./canvas-store.js";

const ZONE_LABELS = {
  g0: "G0 导航",
  z1: "区 1 问题与事实",
  z2: "区 2 诊断与切口",
  z3: "区 3 推演骨架",
  z4: "区 4 产出与行动",
  z5: "区 5 沉淀与批注",
  other: "其他分组",
  loose: "散落卡",
};

/** 从分组标题判归属：G0 或 区 1~区 5。 */
export function zoneOfLabel(label) {
  const t = String(label || "");
  if (/G0/i.test(t)) return "g0";
  const m = t.match(/区\s*([1-5])/);
  return m ? `z${m[1]}` : null;
}

function groupByZone(canvasObj) {
  const groups = (canvasObj.nodes || []).filter((n) => n.type === "group");
  return groups.map((g) => ({ group: g, zone: zoneOfLabel(g.label) }));
}

/** 找到包住该节点的最小分组（原生画布允许分组套分组）。 */
function owningGroup(node, zones) {
  let best = null;
  let bestArea = Infinity;
  for (const item of zones) {
    if (!centerInside(node, item.group)) continue;
    const area = item.group.width * item.group.height;
    if (area < bestArea) {
      bestArea = area;
      best = item;
    }
  }
  return best;
}

function clip(text, size = 44) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  return s.length > size ? `${s.slice(0, size)}…` : s;
}

function titleOf(node) {
  const first = String(node.text || "").split("\n").find((line) => line.trim());
  return clip((first || "").replace(/^#+\s*/, "").replace(/\*\*/g, ""), 26);
}

/**
 * 分析画布。
 * @param {object} canvasObj 画布数据
 * @param {object} prevHashesMap 上一轮节点哈希表，用于标出本轮变过的节点
 * @returns {{snapshot: object, curHashes: object}}
 */
export function analyzeCanvas(canvasObj, prevHashesMap) {
  const canvas = canvasObj && typeof canvasObj === "object" ? canvasObj : { nodes: [], edges: [] };
  const nodes = Array.isArray(canvas.nodes) ? canvas.nodes : [];
  const edges = Array.isArray(canvas.edges) ? canvas.edges : [];
  const zones = groupByZone(canvas);

  const cards = nodes.filter((n) => n.type !== "group");
  const linked = new Set();
  for (const e of edges) {
    linked.add(e.fromNode);
    linked.add(e.toNode);
  }

  const counts = { g0: 0, z1: 0, z2: 0, z3: 0, z4: 0, z5: 0, other: 0, loose: 0 };
  const zoneOf = new Map();
  for (const node of cards) {
    const owner = owningGroup(node, zones);
    const zone = owner ? owner.zone || "other" : "loose";
    zoneOf.set(node.id, zone);
    counts[zone] += 1;
  }

  const total = cards.length;
  const left = counts.z1 + counts.z2;
  const right = counts.z4 + counts.z5;
  const isolatedNodes = cards.filter((n) => !linked.has(n.id));
  const overlong = cards.filter(
    (n) => n.type === "text" && zoneOf.get(n.id) !== "z5" && String(n.text || "").length > 300,
  );

  const curHashes = {};
  for (const node of nodes) {
    curHashes[node.id] = hashText([
      node.type, node.x, node.y, node.width, node.height,
      node.text || "", node.file || "", node.label || "", node.url || "",
    ].join("|"));
  }
  const changedIds = prevHashesMap
    ? nodes.filter((n) => prevHashesMap[n.id] && prevHashesMap[n.id] !== curHashes[n.id]).map((n) => n.id)
    : [];

  const pct = (part) => (total > 0 ? Math.round((part / total) * 100) : 0);
  const live = nodes.filter((n) => n.type === "group").map((n) => n.id);
  const alerts = [];

  if (total > 0 && right / total > 0.6 && left / total < 0.25 && counts.z1 < 3) {
    alerts.push({
      code: "A1_右半偏科",
      title: "右半区堆料，问题区还空着",
      detail: `右半区 ${right} 张占 ${pct(right)}%，左半区 ${left} 张占 ${pct(left)}%，区 1 只有 ${counts.z1} 张。`,
      nodeIds: cards.filter((n) => ["z4", "z5"].includes(zoneOf.get(n.id))).map((n) => n.id),
    });
  }

  if (isolatedNodes.length >= 5) {
    alerts.push({
      code: "A2_孤立卡过多",
      title: "有卡片还没接进主线",
      detail: `${isolatedNodes.length} 张卡没有任何连线，先说清它和主线的因果关系。`,
      nodeIds: isolatedNodes.map((n) => n.id),
    });
  }

  if (overlong.length) {
    const worst = overlong.reduce((a, b) => (String(a.text).length >= String(b.text).length ? a : b));
    alerts.push({
      code: "A3_单卡超300字",
      title: "单卡塞太多，判断被埋住",
      detail: `「${titleOf(worst)}」已有 ${String(worst.text || "").length} 字，超过 300 字上限。`,
      nodeIds: overlong.map((n) => n.id),
    });
  }

  if (left >= 5 && counts.z4 === 0) {
    alerts.push({
      code: "A4_产出区空置",
      title: "想了很多，产出区还是空的",
      detail: `左半区累计 ${left} 张，区 4（产出与行动）仍是 0 张。`,
      nodeIds: cards.filter((n) => ["z1", "z2"].includes(zoneOf.get(n.id))).map((n) => n.id),
    });
  }

  const snapshot = {
    generatedAt: new Date().toISOString(),
    total,
    counts,
    zoneLabels: ZONE_LABELS,
    left,
    right,
    ratios: { left: pct(left), right: pct(right) },
    isolated: isolatedNodes.length,
    overlong: overlong.length,
    chars: {
      max: cards.reduce((m, n) => Math.max(m, String(n.text || "").length), 0),
      total: cards.reduce((sum, n) => sum + String(n.text || "").length, 0),
    },
    metrics: [
      { code: "A1", label: "左右配比", value: `左 ${pct(left)}% / 右 ${pct(right)}%` },
      { code: "A2", label: "孤立卡", value: `${isolatedNodes.length} 张` },
      { code: "A3", label: "最长单卡", value: `${snapshotCharMax(cards)} 字` },
      { code: "A4", label: "产出区", value: `${counts.z4} 张` },
    ],
    groupIds: live,
    alerts,
    changedIds,
    zoneOf: Object.fromEntries(zoneOf),
  };

  return { snapshot, curHashes, questions: buildQuestions(alerts, cards, zoneOf) };
}

function snapshotCharMax(cards) {
  return cards.reduce((m, n) => Math.max(m, String(n.text || "").length), 0);
}

/** 最多 3 条追问，每条都带画布原文摘要。 */
function buildQuestions(alerts, cards, zoneOf) {
  const byId = new Map(cards.map((n) => [n.id, n]));
  const out = [];
  const push = (alert, text, nodeIds) => {
    const first = nodeIds.map((id) => byId.get(id)).find(Boolean);
    out.push({
      code: alert.code,
      title: alert.title,
      text,
      excerpt: first ? clip(first.text || first.label || first.file || "", 60) : "",
      nodeIds: nodeIds.slice(0, 12),
    });
  };

  for (const alert of alerts) {
    if (out.length >= 3) break;
    if (alert.code === "A1_右半偏科") {
      const sample = alert.nodeIds.map((id) => byId.get(id)).find((n) => n && n.type === "text");
      push(alert, `右半区已经很满，区 1 只有零星几张。原文「${clip(sample?.text || "", 40)}」——这轮真正要解决的问题，能不能一句话写进区 1？`, alert.nodeIds);
    } else if (alert.code === "A2_孤立卡过多") {
      const sample = alert.nodeIds.map((id) => byId.get(id)).find((n) => n && n.type === "text");
      push(alert, `有 ${alert.nodeIds.length} 张卡没接线。原文「${clip(sample?.text || "", 40)}」——它是这轮要用的证据，还是可以先收进区 5？`, alert.nodeIds);
    } else if (alert.code === "A3_单卡超300字") {
      const longest = alert.nodeIds.map((id) => byId.get(id)).filter(Boolean)
        .sort((a, b) => String(b.text || "").length - String(a.text || "").length)[0];
      push(alert, `这张卡已经 ${String(longest?.text || "").length} 字，开头是「${clip(longest?.text || "", 40)}」。哪一句才是你这轮非留不可的判断？`, alert.nodeIds);
    } else if (alert.code === "A4_产出区空置") {
      const sample = alert.nodeIds.map((id) => byId.get(id)).find((n) => n && n.type === "text");
      push(alert, `左半区已经 ${alert.nodeIds.length} 张，区 4 还是 0 张。原文「${clip(sample?.text || "", 40)}」——这周的下一步动作，落到哪张卡、谁去做？`, alert.nodeIds);
    }
  }
  return out.slice(0, 3);
}

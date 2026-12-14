/**
 * 视图数据模型：JSON Canvas 1.0 ⇄ @xyflow/react 节点/连线互转，以及卡片排版小工具。
 * 只做纯数据换算，不碰 DOM、不碰磁盘。
 */

import { cleanStandardCanvas, createEmptyMeta } from "../core/canvas-store.js";

export const SIDES = ["top", "right", "bottom", "left"];

/** JSON Canvas 的方位词直接对应 react-flow 的 Handle 位置。 */
export function sideOfHandle(handleId, fallback) {
  const raw = String(handleId || "");
  const side = raw.slice(raw.indexOf("-") + 1);
  return SIDES.includes(side) ? side : fallback;
}

export function sourceHandleId(side) {
  return `s-${SIDES.includes(side) ? side : "right"}`;
}

export function targetHandleId(side) {
  return `t-${SIDES.includes(side) ? side : "left"}`;
}

/** 正文里塞了 <svg> 代码块，或元数据声明了无框矢量图，都算原理蓝图节点。 */
export function isBlueprint(node, metaEntry) {
  if (!node || node.type !== "text") return false;
  if (metaEntry && metaEntry.role === "frameless-media") return true;
  return /<svg[\s>]/i.test(String(node.text || ""));
}

export function roleOf(metaEntry) {
  return (metaEntry && metaEntry.role) || "card";
}

/** 取正文第一行做标题：去掉 ### 与 ** 之类的标记。 */
export function titleOf(text) {
  const first = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  return String(first || "").replace(/^#+\s*/, "").replace(/\*\*/g, "");
}

/** 标题之外的剩余正文行。 */
export function bodyLinesOf(text) {
  const lines = String(text || "").split("\n");
  const idx = lines.findIndex((line) => line.trim());
  if (idx < 0) return [];
  return lines.slice(idx + 1).filter((line) => line.trim().length > 0);
}

/** 卡片按内容自适应高度：只为编辑后的落盘尺寸兜底，不做实时重排。 */
export function estimateHeight(text, width) {
  const cols = Math.max(8, Math.floor((Math.max(160, width) - 40) / 14));
  let rows = 0;
  for (const line of String(text || "").split("\n")) {
    rows += Math.max(1, Math.ceil(line.length / cols));
  }
  rows = Math.max(2, rows);
  return Math.min(560, Math.max(120, Math.round(rows * 23 + 46)));
}

/** 极简行级差异：只标出被删掉与被新增的行，够看清改了什么。 */
export function diffLines(before, after) {
  const a = String(before || "").split("\n");
  const b = String(after || "").split("\n");
  const n = a.length;
  const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ kind: "del", text: a[i] });
    i += 1;
  }
  while (j < m) {
    out.push({ kind: "add", text: b[j] });
    j += 1;
  }
  return out.slice(0, 40);
}

/** 画布对象 → react-flow 节点数组。 */
export function toFlowNodes(canvas, meta) {
  const nodesMeta = (meta && meta.nodesMeta) || {};
  const proposals = (meta && Array.isArray(meta.proposals) ? meta.proposals : []);
  const byId = new Map();
  for (const proposal of proposals) {
    if (!byId.has(proposal.targetNodeId)) byId.set(proposal.targetNodeId, proposal);
  }
  // 前置卡标题表：受阻卡要当场说清「在等哪几张」，不在卡片里再翻一遍画布。
  const titleById = new Map();
  for (const node of canvas.nodes || []) {
    titleById.set(node.id, titleOf(node.text || node.label || node.file || ""));
  }

  const mapped = (canvas.nodes || []).map((node) => {
    const entry = nodesMeta[node.id] || {};
    const folded = entry.archiveTier === "half";
    const proposal = byId.get(node.id) || null;
    const common = {
      id: node.id,
      position: { x: node.x, y: node.y },
      style: { width: node.width, height: node.height },
      selected: false,
      hidden: folded,
    };
    if (node.type === "group") {
      return {
        ...common,
        type: "frame",
        draggable: false,
        selectable: false,
        zIndex: 0,
        data: { label: String(node.label || "分组"), folded },
      };
    }
    if (node.type === "file") {
      return {
        ...common,
        type: "media",
        data: {
          file: String(node.file || ""),
          role: roleOf(entry),
          caption: String(node.file || "").split("/").pop(),
          locked: entry.locked === true,
          proposal,
        },
      };
    }
    if (isBlueprint(node, entry)) {
      return {
        ...common,
        type: "blueprint",
        data: {
          text: String(node.text || ""),
          role: roleOf(entry),
          locked: entry.locked === true,
          proposal,
        },
      };
    }
    return {
      ...common,
      type: "card",
      data: {
        text: String(node.text || ""),
        role: roleOf(entry),
        locked: entry.locked === true,
        stale: entry.stale === true,
        frontierStatus: entry.frontierStatus || null,
        recommended: entry.recommended === true,
        cost: String(entry.cost || ""),
        dependsOn: Array.isArray(entry.dependsOn) ? entry.dependsOn : [],
        dependsOnTitles: (Array.isArray(entry.dependsOn) ? entry.dependsOn : [])
          .map((id) => titleById.get(id))
          .filter(Boolean),
        foldedGroupId: entry.foldedGroupId || null,
        verifiedAt: entry.verifiedAt || null,
        proposal,
      },
    };
  });

  // 分组画框永远垫在卡片下面：先渲染分组，后渲染卡片。
  return mapped.sort((a, b) => (a.type === "frame" ? 0 : 1) - (b.type === "frame" ? 0 : 1));
}

/** 画布对象 → react-flow 连线数组。 */
export function toFlowEdges(canvas, meta) {
  const edgesMeta = (meta && meta.edgesMeta) || {};
  return (canvas.edges || []).map((edge) => {
    const entry = edgesMeta[edge.id] || {};
    const route = entry.route === "curve" ? "curve" : "ortho";
    return {
      id: edge.id,
      source: edge.fromNode,
      target: edge.toNode,
      sourceHandle: sourceHandleId(edge.fromSide),
      targetHandle: targetHandleId(edge.toSide),
      type: "pill",
      markerEnd: edge.toEnd === "arrow" ? "url(#cmv-arrow)" : undefined,
      data: {
        label: String(edge.label || ""),
        route,
        strength: entry.strength || "solid",
        semantic: entry.semantic || null,
        color: edge.color || null,
      },
    };
  });
}

/**
 * 祖先聚光灯：只保留「问题锚点 + 目标卡 + 它真正的上游链路」。
 * 纯函数，画布格式（fromNode/toNode）与视图格式（source/target）都吃得下。
 * 旁路分支不进来：只沿指向当前节点的连线反向一层层往上收。
 * @returns {{nodeIds: Set<string>, edgeIds: Set<string>, chainTitles: string[], chainIds: string[], steps: number}}
 */
export function computeAncestorSpotlight(targetId, nodes, edges, meta) {
  const list = Array.isArray(nodes) ? nodes : [];
  const byId = new Map();
  for (const node of list) {
    if (node && node.id) byId.set(node.id, node);
  }
  const id = String(targetId || "");
  const nodeIds = new Set();
  const edgeIds = new Set();
  if (!id || !byId.has(id)) {
    return { nodeIds, edgeIds, chainTitles: [], chainIds: [], steps: 0 };
  }

  const incoming = new Map();
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (!edge) continue;
    const from = String(edge.fromNode ?? edge.source ?? "");
    const to = String(edge.toNode ?? edge.target ?? "");
    if (!from || !to) continue;
    if (!incoming.has(to)) incoming.set(to, []);
    incoming.get(to).push({ from, edgeId: String(edge.id || "") });
  }

  const depth = new Map([[id, 0]]);
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift();
    const step = depth.get(cur);
    for (const link of incoming.get(cur) || []) {
      if (!byId.has(link.from)) continue;
      if (link.edgeId) edgeIds.add(link.edgeId);
      if (depth.has(link.from)) continue;
      depth.set(link.from, step + 1);
      queue.push(link.from);
    }
  }

  // 上游最远的那张排最前：拼给 AI 的上下文按「上游 → 当前」读才顺。
  const ordered = [...depth.keys()].sort((a, b) => depth.get(b) - depth.get(a));
  const nodesMeta = (meta && meta.nodesMeta) || {};
  const anchorIds = list
    .filter((node) => node && node.id && (nodesMeta[node.id] || {}).role === "anchor")
    .map((node) => node.id);

  const chainIds = [];
  for (const anchorId of anchorIds) {
    if (!depth.has(anchorId)) chainIds.push(anchorId);
  }
  chainIds.push(...ordered);
  for (const nodeId of chainIds) nodeIds.add(nodeId);

  const chainTitles = chainIds.map((nodeId) => {
    const node = byId.get(nodeId);
    return titleOf(node?.text || node?.label || node?.file || "");
  }).filter(Boolean);

  let steps = 0;
  for (const step of depth.values()) steps = Math.max(steps, step);

  return { nodeIds, edgeIds, chainTitles, chainIds, steps };
}

/** react-flow 节点/连线 → 官方 JSON Canvas（只留官方键，元数据另存）。 */
export function toCanvas(nodes, edges) {
  const official = [];
  for (const node of nodes) {
    if (node.hidden) {
      // 半折抽屉里的卡仍在盘上，位置与尺寸照旧，只是不进主视野。
    }
    const width = Math.round(Number(node.width || node.style?.width) || 0) || undefined;
    const height = Math.round(Number(node.height || node.style?.height) || 0) || undefined;
    const base = {
      id: node.id,
      x: Math.round(node.position.x),
      y: Math.round(node.position.y),
      width,
      height,
    };
    if (node.type === "frame") {
      official.push({ ...base, type: "group", label: String(node.data?.label || "") });
    } else if (node.type === "media") {
      official.push({ ...base, type: "file", file: String(node.data?.file || "") });
    } else if (node.type === "blueprint") {
      official.push({ ...base, type: "text", text: String(node.data?.text || "") });
    } else {
      official.push({ ...base, type: "text", text: String(node.data?.text || "") });
    }
  }
  const flowEdges = edges.map((edge) => ({
    id: edge.id,
    fromNode: edge.source,
    toNode: edge.target,
    fromSide: sideOfHandle(edge.sourceHandle, "right"),
    toSide: sideOfHandle(edge.targetHandle, "left"),
    toEnd: edge.markerEnd ? "arrow" : "none",
    label: String(edge.data?.label || ""),
  }));
  return cleanStandardCanvas({ nodes: official, edges: flowEdges });
}

/** 兜底的空元数据。 */
export function emptyMeta() {
  return createEmptyMeta();
}

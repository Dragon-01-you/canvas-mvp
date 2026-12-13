/**
 * 视图渲染与交互层。
 * 光学纸面卡片、2 档景深缩放、无框标题/图片、画框目录、8 图标紧凑坞、
 * 轻量标注笔、四边端口连线、分组拖拽条、文件拖入、撤销历史、编辑弹窗、
 * 冲突提示条与侦探抽屉。
 */

import {
  cleanStandardCanvas,
  reconcileMeta,
  newId,
  getNode,
  upsertNode,
  removeNodes,
  upsertEdge,
  removeEdges,
  centerInside,
  nodesInGroup,
  nodesInRect,
  canvasBounds,
  createTextNode,
  createGroupNode,
  createFileNode,
  createEdge,
  makeSummary,
} from "../core/canvas-store.js";
import {
  snap8,
  buildSixZoneTemplate,
  alignGroupGrid,
  computeEdgeGeometry,
  autoSides,
} from "../core/layout.js";
import { analyzeCanvas, zoneOfLabel } from "../core/detective.js";

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|svg)$/i;
const VIDEO_EXT = /\.(mp4|webm)$/i;
const TEXT_EXT = /\.(md|txt)$/i;
const ZOOM_FAR = 0.55;
const HISTORY_LIMIT = 30;
const DROP_LIMIT_MB = { image: 4, text: 1, video: 15 };

const PEN_WIDTHS = [
  { width: 2, label: "细", opacity: 1 },
  { width: 4, label: "中", opacity: 1 },
  { width: 14, label: "荧光", opacity: 0.28 },
];
const PEN_COLORS = [
  { color: "#1B1A18", label: "深炭" },
  { color: "#E8540F", label: "克制橙" },
  { color: "#F59E0B", label: "暖黄荧光" },
];

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === "class") el.className = value;
    else if (key === "style" && value && typeof value === "object") Object.assign(el.style, value);
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (value === true) el.setAttribute(key, "");
    else if (value !== false && value != null) el.setAttribute(key, String(value));
  }
  for (const child of children.flat(3)) {
    if (child == null || child === false) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
}

function svgIcon(paths) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths;
  return svg;
}

/** SVG 命名空间元素（path、polyline 必须走这条，不能用 document.createElement）。 */
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    el.setAttribute(key, String(value));
  }
  for (const child of children.flat(2)) {
    if (child == null) continue;
    el.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** 笔迹平滑：相邻点取中点作锚，二次贝塞尔（M + Q）连成顺手的一条线。 */
function inkPath(points) {
  if (!points || !points.length) return "";
  const [first] = points;
  if (points.length === 1) return `M ${first[0]} ${first[1]} L ${first[0] + 0.01} ${first[1]}`;
  let d = `M ${first[0]} ${first[1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const cur = points[i];
    const next = points[i + 1];
    const mx = (cur[0] + next[0]) / 2;
    const my = (cur[1] + next[1]) / 2;
    d += ` Q ${cur[0]} ${cur[1]} ${mx} ${my}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last[0]} ${last[1]}`;
}

const DOCK_ITEMS = [
  { id: "select", title: "选择 / 框选 / 平移（按住 Shift 框选）", path: '<path d="M5 3l13 7.5-5.6 1.6L9.8 19z"/>' },
  { id: "card", title: "新建纸面卡片", path: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M12 9v6M9 12h6"/>' },
  { id: "title-file", title: "新建无框标题 / 插入工作区文件", path: '<path d="M4 7V5h16v2M12 5v14"/>' },
  { id: "group", title: "新建分组画框", path: '<rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="3 3"/>' },
  { id: "link", title: "连线模式", path: '<circle cx="6" cy="7" r="2.5"/><circle cx="18" cy="17" r="2.5"/><path d="M8 8.5l8 7"/>' },
  { id: "pen", title: "轻量标注与圈选笔", path: '<path d="M4 20l3.4-1L18 8.4 15.6 6 5 16.6z"/><path d="M14 7.6l2.4 2.4"/>' },
  { id: "template", title: "一键铺开 6 分区解题骨架", path: '<rect x="3.5" y="4" width="7.5" height="6" rx="1"/><rect x="13" y="4" width="7.5" height="6" rx="1"/><rect x="3.5" y="14" width="17" height="6" rx="1"/>' },
  { id: "detective", title: "暗线侦探状态灯", path: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>' },
];

const SIDES = ["top", "right", "bottom", "left"];

function firstLine(text) {
  const line = String(text || "").split("\n").map((s) => s.trim()).find(Boolean) || "";
  return line.replace(/^#+\s*/, "").replace(/\*\*/g, "");
}

function bodyText(text) {
  const lines = String(text || "").split("\n").map((s) => s.trim());
  const idx = lines.findIndex((s) => s.startsWith("#"));
  const rest = idx >= 0 ? lines.slice(idx + 1) : lines;
  return rest
    .filter(Boolean)
    .slice(0, 8)
    .map((s) => s.replace(/^#+\s*/, "").replace(/\*\*/g, "").replace(/^[-*]\s+/, "· "))
    .join("\n");
}

function fileTitle(path) {
  return String(path || "").split(/[\\/]/).pop() || "未命名文件";
}

/** 端口在世界坐标里的落点。 */
function portPointOf(node, side) {
  switch (side) {
    case "left": return { x: node.x, y: node.y + node.height / 2 };
    case "right": return { x: node.x + node.width, y: node.y + node.height / 2 };
    case "top": return { x: node.x + node.width / 2, y: node.y };
    default: return { x: node.x + node.width / 2, y: node.y + node.height };
  }
}

export function createRenderer({ bridge }) {
  const state = {
    canvasPath: "",
    canvas: { nodes: [], edges: [] },
    meta: reconcileMeta({ nodes: [], edges: [] }, {}),
    mtimeMs: 0,
    scale: 1,
    tx: 0,
    ty: 0,
    tool: "select",
    routeMode: "ortho",
    selected: new Set(),
    linkFrom: null,
    theme: "light",
    magnifier: false,
    detective: null,
    conflict: null,
    assetCache: new Map(),
    annotations: [],
    draftPoints: null,
    pen: { color: "#1B1A18", width: 2, opacity: 1 },
    saving: false,
    pendingSave: false,
    saveTimer: null,
    highlightTimer: null,
    loadedOnce: false,
    lastStrokeBox: null,
  };

  const history = { stack: [], index: -1, limit: HISTORY_LIMIT };
  const dom = {};

  // —— 基础设施 ——

  function toast(message, ms = 2200) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.hidden = false;
    clearTimeout(dom.toast._timer);
    dom.toast._timer = setTimeout(() => { dom.toast.hidden = true; }, ms);
  }

  function roleOf(id) {
    const entry = state.meta.nodesMeta && state.meta.nodesMeta[id];
    return entry && entry.role ? entry.role : "card";
  }

  function routeOf(id) {
    const entry = state.meta.edgesMeta && state.meta.edgesMeta[id];
    return entry && entry.route ? entry.route : "ortho";
  }

  function cardNodes() {
    return (state.canvas.nodes || []).filter((n) => n.type !== "group");
  }

  function zoneOfNode(node) {
    const cached = state.detective && state.detective.zoneOf ? state.detective.zoneOf[node.id] : "";
    if (cached) return cached;
    const owners = (state.canvas.nodes || [])
      .filter((n) => n.type === "group" && centerInside(node, n))
      .sort((a, b) => a.width * a.height - b.width * b.height);
    return owners.length ? zoneOfLabel(owners[0].label) || "" : "";
  }

  // —— 保存状态 ——

  function setSaveStatus(next) {
    if (!dom.saveStatus) return;
    dom.saveStatus.dataset.state = next;
    const text = next === "saving" ? "保存中…"
      : next === "dirty" ? "点此立即存"
        : next === "error" ? "保存失败 · 重试"
          : next === "offline" ? "未连宿主" : "已同步";
    dom.saveStatus.textContent = text;
    dom.saveStatus.title = next === "dirty" ? "点一下立即写盘" : "画布写盘状态";
  }

  // —— 撤销历史 ——

  function snapshot() {
    return {
      canvas: JSON.parse(JSON.stringify(cleanStandardCanvas(state.canvas))),
      meta: JSON.parse(JSON.stringify(reconcileMeta(state.canvas, state.meta))),
    };
  }

  function resetHistory() {
    history.stack = [snapshot()];
    history.index = 0;
  }

  function commitHistory() {
    if (history.index < 0) { resetHistory(); return; }
    const snap = snapshot();
    const current = history.stack[history.index];
    if (current && JSON.stringify(current) === JSON.stringify(snap)) return;
    history.stack = history.stack.slice(0, history.index + 1);
    history.stack.push(snap);
    if (history.stack.length > history.limit) history.stack.shift();
    history.index = history.stack.length - 1;
  }

  function applySnapshot(snap) {
    state.canvas = cleanStandardCanvas(snap.canvas);
    state.meta = reconcileMeta(state.canvas, snap.meta);
    state.selected.clear();
    state.linkFrom = null;
    recomputeDetective();
    renderAll();
    setSaveStatus("dirty");
    persistSoon(420);
  }

  function undo() {
    if (history.index <= 0) { toast("已经是最早一步"); return false; }
    history.index -= 1;
    applySnapshot(history.stack[history.index]);
    return true;
  }

  function redo() {
    if (history.index >= history.stack.length - 1) { toast("已经是最新一步"); return false; }
    history.index += 1;
    applySnapshot(history.stack[history.index]);
    return true;
  }

  // —— 视图变换 ——

  function applyTransform() {
    dom.stage.style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`;
    dom.stage.style.setProperty("--scale", String(state.scale));
    dom.stage.classList.toggle("zoom-far", state.scale < ZOOM_FAR);
    if (dom.zoomReadout) dom.zoomReadout.textContent = `${Math.round(state.scale * 100)}%`;
    if (dom.viewport) {
      dom.viewport.classList.toggle("tool-draw-group", state.tool === "draw-group");
      dom.viewport.classList.toggle("tool-pen", state.tool === "pen");
    }
  }

  function toCanvas(clientX, clientY) {
    const rect = dom.viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - state.tx) / state.scale,
      y: (clientY - rect.top - state.ty) / state.scale,
    };
  }

  function fitView() {
    const rect = dom.viewport.getBoundingClientRect();
    const bounds = canvasBounds(state.canvas);
    if (!bounds.width || !bounds.height) {
      state.scale = 1;
      state.tx = 40;
      state.ty = 40;
      applyTransform();
      return;
    }
    const pad = 80;
    const scale = Math.min(
      (rect.width - pad * 2) / bounds.width,
      (rect.height - pad * 2) / bounds.height,
      1.15,
    );
    state.scale = Math.max(0.2, Math.min(2.2, scale));
    state.tx = rect.width / 2 - (bounds.x + bounds.width / 2) * state.scale;
    state.ty = rect.height / 2 - (bounds.y + bounds.height / 2) * state.scale;
    applyTransform();
  }

  /**
   * 飞到一个分区：按视口宽高算出能同时看清「分区顶边 + 首张卡」的倍率。
   * 下限 0.62 保清楚，上限 1.05 防过近，落点固定左上对齐。
   */
  function flyTo(target) {
    const rect = dom.viewport.getBoundingClientRect();
    const first = nodesInGroup(state.canvas, target.id).sort((a, b) => (a.y - b.y) || (a.x - b.x))[0];
    const focusBottom = first
      ? Math.max(first.y + first.height + 28, target.y + 220)
      : target.y + Math.max(240, target.height * 0.45);
    const focusHeight = Math.max(200, focusBottom - target.y);
    const padX = 26;
    const padTop = 54;
    const byWidth = (rect.width - padX * 2) / Math.max(160, target.width);
    const byHeight = (rect.height - padTop - 52) / focusHeight;
    const scale = Math.max(0.62, Math.min(1.05, Math.min(byWidth, byHeight)));
    const to = { scale, tx: padX - target.x * scale, ty: padTop - target.y * scale };
    animateView(to, 360);
  }

  function animateView(to, dur = 340) {
    const from = { tx: state.tx, ty: state.ty, scale: state.scale };
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      const e = 1 - (1 - t) ** 3;
      state.scale = from.scale + (to.scale - from.scale) * e;
      state.tx = from.tx + (to.tx - from.tx) * e;
      state.ty = from.ty + (to.ty - from.ty) * e;
      applyTransform();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function viewportCenter() {
    const rect = dom.viewport.getBoundingClientRect();
    return {
      x: (rect.width / 2 - state.tx) / state.scale,
      y: (rect.height / 2 - state.ty) / state.scale,
    };
  }

  /** 首次进入：贴着 Start here 以可读比例落地，而不是把整块母版缩成远景。 */
  function initialView() {
    const nodes = state.canvas.nodes || [];
    const anchor = nodes.find((n) => n.type === "text" && /start here/i.test(n.text || ""))
      || nodes.find((n) => n.type === "group" && /G0/i.test(n.label || ""))
      || nodes.find((n) => n.type === "group");
    const rect = dom.viewport.getBoundingClientRect();
    if (!anchor) {
      fitView();
      return;
    }
    const scale = Math.max(0.85, Math.min(1.1, rect.width / 560));
    state.scale = scale;
    state.tx = 40 - anchor.x * scale;
    state.ty = 96 - anchor.y * scale;
    applyTransform();
  }

  // —— 渲染 ——

  function renderGroups() {
    dom.groupLayer.replaceChildren();
    const groups = (state.canvas.nodes || []).filter((n) => n.type === "group")
      .sort((a, b) => b.width * b.height - a.width * a.height);
    for (const group of groups) {
      const el = h("div", {
        class: `node node-group${state.selected.has(group.id) ? " selected" : ""}`,
        dataset: { nodeId: group.id },
        style: {
          left: `${group.x}px`, top: `${group.y}px`,
          width: `${group.width}px`, height: `${group.height}px`,
        },
      },
        h("div", { class: "group-header", title: "按住拖走整个分区 · 双击改名" },
          h("span", { class: "group-label" }, group.label || "未命名分区"),
          h("button", {
            class: "align-btn",
            title: "等距排齐",
            onclick: (e) => {
              e.stopPropagation();
              try {
                alignGroupGrid(state.canvas, group.id);
                recomputeDetective();
                renderAll();
                commitHistory();
                persistSoon();
                toast("已按整洁列宽排齐");
              } catch (err) {
                toast(err.message || "排齐失败");
              }
            },
          }, svgIcon('<path d="M4 6h16M4 12h16M4 18h16"/>'))),
        ...["top", "right", "bottom", "left"].map((side) => h("span", {
          class: `group-edge group-edge-${side}`,
          dataset: { edge: side },
          title: "拖框边只挪框，不动里面的卡",
        })),
        h("span", { class: "group-resize", title: "拖动改分组大小" }),
      );
      dom.groupLayer.append(el);
    }
  }

  function nodeDot(node) {
    const entry = state.meta.nodesMeta && state.meta.nodesMeta[node.id];
    const linked = (state.canvas.edges || []).some((e) => e.fromNode === node.id || e.toNode === node.id);
    const cls = entry && entry.isFocus ? "dot dot-focus" : linked ? "dot" : "dot dot-idle";
    return h("span", { class: cls, title: entry && entry.isFocus ? "本轮焦点" : linked ? "已接入主线" : "尚未接线" });
  }

  function portsOf() {
    return h("div", { class: "ports" },
      ...SIDES.map((side) => h("span", {
        class: `port port-${side}`,
        dataset: { side },
        title: "按住拖到另一张卡即可连线",
      })));
  }

  function hydrateAsset(container, filePath, mode) {
    container.dataset.assetPath = filePath;
    if (!filePath) {
      container.textContent = "未指定文件";
      return;
    }
    if (!bridge.isConnected) {
      container.textContent = `${fileTitle(filePath)}（独立预览不可读本地文件）`;
      return;
    }
    container.textContent = "读取中…";
    let pending = state.assetCache.get(filePath);
    if (!pending) {
      pending = bridge.readVaultAsset(filePath).catch((err) => ({ error: err.message || String(err) }));
      state.assetCache.set(filePath, pending);
    }
    pending.then((res) => {
      if (container.dataset.assetPath !== filePath) return;
      if (!res || res.error) {
        container.textContent = `读取失败：${(res && res.error) || "未知原因"}`;
        return;
      }
      if (res.kind === "image") {
        const img = h("img", { class: mode === "media" ? "media-img" : "thumb-img", alt: fileTitle(filePath), src: res.dataUri });
        container.replaceChildren(img);
        return;
      }
      if (res.kind === "video") {
        const video = h("video", {
          class: "video-holder",
          src: res.dataUri,
          controls: true,
          playsinline: true,
          preload: "metadata",
        });
        container.replaceChildren(video);
        return;
      }
      container.classList.add("text-body");
      container.textContent = res.text || "（空文件）";
      if (res.truncated) container.append(h("span", { class: "truncated-mark" }, "…点击展开全文"));
    });
  }

  function renderNodes() {
    dom.nodeLayer.replaceChildren();
    for (const node of cardNodes()) {
      const role = roleOf(node.id);
      const selected = state.selected.has(node.id) ? " selected" : "";
      const wrapStyle = {
        left: `${node.x}px`, top: `${node.y}px`,
        width: `${node.width}px`, height: `${node.height}px`,
      };

      if (role === "frameless-title" && node.type === "text") {
        dom.nodeLayer.append(h("div", {
          class: `node node-frameless${selected}`,
          dataset: { nodeId: node.id },
          style: wrapStyle,
        }, h("div", { class: "ft-text" }, String(node.text || "无框标题")), portsOf()));
        continue;
      }

      if (role === "frameless-media" && node.type === "file") {
        const holder = h("div", { class: "media-holder" });
        dom.nodeLayer.append(h("div", {
          class: `node node-frameless-media${selected}`,
          dataset: { nodeId: node.id },
          style: wrapStyle,
        }, holder, portsOf()));
        hydrateAsset(holder, node.file, "media");
        continue;
      }

      if (node.type === "file") {
        const holder = h("div", { class: "asset-slot" });
        const label = VIDEO_EXT.test(node.file || "")
          ? "短视频"
          : IMAGE_EXT.test(node.file || "") ? "本地图片" : "工作区笔记";
        dom.nodeLayer.append(h("div", {
          class: `node node-card${selected}`,
          dataset: { nodeId: node.id },
          style: wrapStyle,
        },
          h("div", { class: "node-head" },
            h("span", { class: "node-title" }, fileTitle(node.file)),
            nodeDot(node)),
          holder,
          h("div", { class: "node-foot" }, label),
          portsOf()));
        hydrateAsset(holder, node.file, "thumb");
        continue;
      }

      const text = String(node.text || "");
      const chars = text.length;
      dom.nodeLayer.append(h("div", {
        class: `node node-card${selected}`,
        dataset: { nodeId: node.id },
        style: wrapStyle,
      },
        h("div", { class: "node-head" },
          h("span", { class: "node-title" }, firstLine(text) || "空白卡片"),
          nodeDot(node)),
        h("div", { class: "node-body" }, bodyText(text) || "双击写内容"),
        h("div", { class: "node-foot" }, `${chars} 字`),
        portsOf()));
    }
    applyHighlightClasses();
  }

  function renderEdges() {
    const layer = dom.edgeLayer;
    layer.replaceChildren();
    dom.edgeLabelLayer.replaceChildren();
    const byId = new Map((state.canvas.nodes || []).map((n) => [n.id, n]));
    for (const edge of state.canvas.edges || []) {
      const from = byId.get(edge.fromNode);
      const to = byId.get(edge.toNode);
      if (!from || !to) continue;
      const route = routeOf(edge.id);
      const geo = computeEdgeGeometry(from, edge.fromSide, to, edge.toSide, route);
      const cls = `edge edge-${route}`;
      const hit = s("path", { class: "edge-hit", d: geo.path });
      hit.addEventListener("click", (e) => { e.stopPropagation(); openEdgeEditor(edge.id); });
      layer.append(
        hit,
        s("path", { class: cls, d: geo.path, "marker-end": `url(#edge-arrow-${route})` }),
      );
      const label = h("div", {
        class: "edge-label",
        style: { left: `${geo.labelX}px`, top: `${geo.labelY}px` },
        title: "点击改动词短语或切换线路",
        onclick: (e) => { e.stopPropagation(); openEdgeEditor(edge.id); },
      }, edge.label || "连接");
      dom.edgeLabelLayer.append(label);
    }
  }

  function renderAnnotations() {
    dom.inkLayer.replaceChildren();
    for (const stroke of state.meta.annotations || []) {
      dom.inkLayer.append(s("path", {
        class: "ink-stroke",
        d: inkPath(stroke.points),
        stroke: stroke.color,
        "stroke-width": stroke.width,
        opacity: stroke.opacity == null ? 1 : stroke.opacity,
      }));
    }
    if (state.draftPoints && state.draftPoints.length) {
      dom.inkLayer.append(s("path", {
        class: "ink-stroke ink-draft",
        d: inkPath(state.draftPoints),
        stroke: state.pen.color,
        "stroke-width": state.pen.width,
        opacity: state.pen.opacity,
      }));
    }
  }

  function renderSelection() {
    const all = [
      ...dom.nodeLayer.querySelectorAll(".node"),
      ...dom.groupLayer.querySelectorAll(".node"),
    ];
    for (const el of all) el.classList.toggle("selected", state.selected.has(el.dataset.nodeId));
    for (const el of dom.nodeLayer.querySelectorAll(".node")) {
      el.classList.toggle("link-source", Boolean(state.linkFrom) && el.dataset.nodeId === state.linkFrom);
    }
    updateHudState();
  }

  function applyHighlightClasses() {
    if (!state.highlightIds || !state.highlightIds.length) return;
    for (const id of state.highlightIds) {
      const el = dom.nodeLayer.querySelector(`[data-node-id="${id}"]`);
      if (el) el.classList.add("ai-highlight");
    }
  }

  function highlight(ids, ms = 2500) {
    state.highlightIds = Array.from(new Set(ids || []));
    applyHighlightClasses();
    for (const id of state.highlightIds) {
      const el = dom.nodeLayer.querySelector(`[data-node-id="${id}"]`);
      if (el) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    clearTimeout(state.highlightTimer);
    state.highlightTimer = setTimeout(() => {
      state.highlightIds = [];
      for (const el of dom.nodeLayer.querySelectorAll(".ai-highlight")) el.classList.remove("ai-highlight");
    }, ms);
  }

  function renderDrawer() {
    if (!dom.frameList) return;
    dom.frameList.replaceChildren();
    const groups = (state.canvas.nodes || []).filter((n) => n.type === "group");
    if (!groups.length) {
      dom.frameList.append(h("li", { class: "frame-empty" }, "还没有分组画框"));
      return;
    }
    for (const group of groups) {
      dom.frameList.append(h("li", {},
        h("button", {
          class: "frame-item",
          onclick: () => { flyTo(group); dom.frameDrawer.hidden = true; },
        },
          h("span", { class: "frame-name" }, group.label || "未命名分区"),
          h("span", { class: "frame-count" }, `${nodesInGroup(state.canvas, group.id).length}`)),
      ));
    }
  }

  function renderDetective() {
    const snap = state.detective;
    if (!snap) return;
    const alertCodes = new Set((snap.alerts || []).map((a) => a.code));
    if (dom.detectiveDot) dom.detectiveDot.classList.toggle("hot", alertCodes.size > 0);

    dom.metricList.replaceChildren();
    for (const metric of snap.metrics || []) {
      dom.metricList.append(h("div", { class: "metric-row" },
        h("span", { class: "metric-code" }, metric.code),
        h("span", { class: "metric-label" }, metric.label),
        h("span", { class: "metric-value" }, metric.value)));
    }

    dom.alertList.replaceChildren();
    if (!snap.alerts || !snap.alerts.length) {
      dom.alertList.append(h("p", { class: "drawer-empty" }, "四条红线都没踩到。继续把判断压到能行动。"));
    } else {
      for (const alert of snap.alerts) {
        dom.alertList.append(h("div", { class: "alert-row" },
          h("div", { class: "alert-head" },
            h("span", { class: "alert-code" }, alert.code),
            h("span", { class: "alert-title" }, alert.title)),
          h("p", { class: "alert-detail" }, alert.detail),
          h("button", {
            class: "ghost-btn",
            onclick: () => highlight(alert.nodeIds || []),
          }, "高亮相关卡")));
      }
    }

    dom.questionList.replaceChildren();
    const questions = snap.questions || [];
    if (!questions.length) {
      dom.questionList.append(h("p", { class: "drawer-empty" }, "暂无追问。"));
    } else {
      for (const q of questions) {
        dom.questionList.append(h("div", { class: "question-row" },
          h("p", { class: "question-text" }, q.text),
          q.excerpt ? h("p", { class: "question-excerpt" }, `原文：${q.excerpt}`) : null,
          h("button", { class: "ghost-btn", onclick: () => highlight(q.nodeIds || []) }, "高亮对应卡")));
      }
    }
  }

  function recomputeDetective() {
    const result = analyzeCanvas(state.canvas, {});
    state.detective = { ...result.snapshot, questions: result.questions };
    state.hashes = result.curHashes;
  }

  function renderAll() {
    renderGroups();
    renderEdges();
    renderNodes();
    renderAnnotations();
    renderDrawer();
    renderDetective();
    applyTransform();
    renderSelection();
  }

  function updateHudState() {
    if (dom.btnBring) dom.btnBring.disabled = state.selected.size === 0;
    if (dom.btnAsk) dom.btnAsk.disabled = state.selected.size === 0;
    if (dom.dock) {
      for (const btn of dom.dock.querySelectorAll(".dock-btn")) {
        const id = btn.dataset.tool;
        const active = (id === "select" && (state.tool === "select" || state.tool === "marquee"))
          || (id === "link" && state.tool === "link")
          || (id === "pen" && state.tool === "pen")
          || (id === "group" && state.tool === "draw-group");
        btn.classList.toggle("active", Boolean(active));
      }
    }
  }

  // —— 保存 ——

  function persistSoon(delay = 420) {
    setSaveStatus("dirty");
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => { persist(); }, delay);
  }

  async function persist() {
    if (!bridge.isConnected) {
      setSaveStatus("offline");
      return;
    }
    if (state.saving) {
      state.pendingSave = true;
      return;
    }
    state.saving = true;
    setSaveStatus("saving");
    try {
      const payload = {
        canvasPath: state.canvasPath,
        canvas: cleanStandardCanvas(state.canvas),
        meta: reconcileMeta(state.canvas, state.meta),
        expectedMtimeMs: state.mtimeMs,
      };
      const res = await bridge.saveCanvas(payload);
      if (res && res.conflict) {
        state.conflict = res;
        setSaveStatus("dirty");
        showConflict(res);
      } else if (res) {
        state.mtimeMs = Number(res.mtimeMs) || state.mtimeMs;
        if (res.meta) state.meta = res.meta;
        if (res.detective) {
          state.detective = res.detective;
          renderDetective();
        }
        setSaveStatus("saved");
      }
    } catch (err) {
      setSaveStatus("error");
      toast(`保存失败：${err.message || err}`);
    } finally {
      state.saving = false;
      if (state.pendingSave) {
        state.pendingSave = false;
        persist();
      }
    }
  }

  function showConflict(info) {
    if (!dom.conflictBar) return;
    dom.conflictBar.hidden = false;
    dom.root.classList.add("has-conflict");
    dom.conflictText.textContent = `检测到外部修改（已另存防丢失）${info && info.conflictPath ? ` · ${fileTitle(info.conflictPath)}` : ""}`;
  }

  function hideConflict() {
    if (dom.conflictBar) dom.conflictBar.hidden = true;
    if (dom.root) dom.root.classList.remove("has-conflict");
  }

  async function reloadLatest() {
    try {
      const res = await bridge.reloadLatest(state.canvasPath);
      if (res && res.canvas) {
        setData(res, { keepView: true });
        hideConflict();
        toast("已重新加载磁盘最新画布");
      }
    } catch (err) {
      toast(`重载失败：${err.message || err}`);
    }
  }

  // —— 数据装载 ——

  function setData(payload, { keepView = false } = {}) {
    state.canvasPath = payload.canvasPath || state.canvasPath;
    state.canvas = cleanStandardCanvas(payload.canvas || { nodes: [], edges: [] });
    state.meta = reconcileMeta(state.canvas, payload.meta || {});
    if (payload.annotations) state.meta.annotations = payload.annotations;
    state.mtimeMs = Number(payload.mtimeMs) || 0;
    state.selected.clear();
    state.linkFrom = null;
    recomputeDetective();
    renderAll();
    resetHistory();
    setSaveStatus(bridge.isConnected ? "saved" : "offline");
    if (!keepView && !state.loadedOnce) {
      state.loadedOnce = true;
      initialView();
    }
    updateHudState();
  }

  // —— 编辑弹窗 ——

  let editing = null;

  function openEditor(target, options = {}) {
    const isNew = options.isNew === true;
    const node = typeof target === "string" ? getNode(state.canvas, target) : target;
    if (!node) return;
    editing = { node, isNew };
    dom.editorTitle.textContent = node.type === "file"
      ? fileTitle(node.file)
      : isNew ? "新建卡片" : "编辑卡片";
    dom.editorText.value = node.type === "text" ? String(node.text || "") : "";
    dom.editorText.hidden = node.type !== "text";
    dom.editorPreview.hidden = node.type === "text";
    if (node.type === "file") hydrateAsset(dom.editorPreview, node.file, "thumb");
    const role = options.role || roleOf(node.id);
    for (const btn of dom.roleButtons) btn.classList.toggle("active", btn.dataset.role === role);
    updateEditorHint();
    dom.editor.hidden = false;
    if (node.type === "text") {
      dom.editorText.focus();
      dom.editorText.setSelectionRange(dom.editorText.value.length, dom.editorText.value.length);
    }
  }

  function closeEditor() {
    dom.editor.hidden = true;
    dom.editorHint.hidden = true;
    editing = null;
  }

  function updateEditorHint() {
    if (!editing) return;
    const node = editing.node;
    const chars = node.type === "text" ? dom.editorText.value.length : 0;
    dom.editorMeta.textContent = node.type === "text"
      ? `${chars} 字 · 完整保留，不做截断`
      : "本地文件卡：内容来自工作区";
    if (node.type !== "text") {
      dom.editorHint.hidden = true;
      return;
    }
    const inZone5 = zoneOfNode(node) === "z5";
    if (!inZone5 && chars > 300) {
      dom.editorHint.hidden = false;
      dom.editorHint.textContent = `当前 ${chars} 字 · 思考卡建议 300 字内；长资料建议直接拖入 .md 文件免检`;
    } else {
      dom.editorHint.hidden = true;
    }
  }

  function saveEditor() {
    if (!editing) return;
    const { node, isNew } = editing;
    const role = (dom.roleButtons.find((b) => b.classList.contains("active")) || {}).dataset?.role || "card";
    if (node.type === "text") {
      node.text = dom.editorText.value;
    }
    if (isNew) {
      state.canvas.nodes.push(node);
      state.meta.nodesMeta[node.id] = { ...(state.meta.nodesMeta[node.id] || {}), role };
      state.selected = new Set([node.id]);
    } else {
      upsertNode(state.canvas, node);
      state.meta.nodesMeta[node.id] = { ...(state.meta.nodesMeta[node.id] || {}), role };
    }
    closeEditor();
    recomputeDetective();
    renderAll();
    commitHistory();
    persistSoon(200);
  }

  // —— 连线标签编辑 ——

  function openEdgeEditor(edgeId) {
    const edge = (state.canvas.edges || []).find((e) => e.id === edgeId);
    if (!edge) return;
    const input = h("input", { class: "param-input", maxlength: "8", value: edge.label || "", placeholder: "动词短语，最多 8 字" });
    const routeBtn = h("button", { class: "param-btn" }, routeOf(edge.id) === "curve" ? "联想弧线" : "主线折线");
    routeBtn.addEventListener("click", () => {
      const next = routeOf(edge.id) === "curve" ? "ortho" : "curve";
      state.meta.edgesMeta[edge.id] = { route: next };
      routeBtn.textContent = next === "curve" ? "联想弧线" : "主线折线";
      renderEdges();
    });
    showPopover([
      h("div", { class: "param-row" }, h("span", { class: "param-label" }, "动词"), input),
      h("div", { class: "param-row" }, h("span", { class: "param-label" }, "线路"), routeBtn),
      h("div", { class: "param-actions" },
        h("button", { class: "param-btn danger", onclick: () => {
          removeEdges(state.canvas, [edge.id]);
          delete state.meta.edgesMeta[edge.id];
          hidePopover();
          recomputeDetective();
          renderAll();
          commitHistory();
          persistSoon();
        } }, "删掉连线"),
        h("button", { class: "param-btn primary", onclick: () => {
          edge.label = input.value.slice(0, 8);
          hidePopover();
          renderAll();
          commitHistory();
          persistSoon();
        } }, "保存")),
    ]);
    input.focus();
  }

  // —— 浮动参数条 ——

  function showPopover(children) {
    dom.paramPop.replaceChildren(...children.filter(Boolean));
    dom.paramPop.hidden = false;
    const dockRect = dom.dock.getBoundingClientRect();
    const width = 260;
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, dockRect.left + dockRect.width / 2 - width / 2));
    dom.paramPop.style.left = `${left}px`;
    dom.paramPop.style.bottom = `${window.innerHeight - dockRect.top + 10}px`;
  }

  function hidePopover() {
    dom.paramPop.hidden = true;
    dom.paramPop.replaceChildren();
  }

  // —— 工具动作 ——

  function draftCard() {
    const center = viewportCenter();
    return createTextNode({
      x: snap8(center.x - 180), y: snap8(center.y - 100),
      width: 360, height: 200,
      text: "### 新卡片\n\n- 先写一句结论：",
    });
  }

  function draftTitle() {
    const center = viewportCenter();
    return createTextNode({
      x: snap8(center.x - 280), y: snap8(center.y - 60),
      width: 560, height: 96,
      text: "新标题",
    });
  }

  function insertFile(path) {
    const center = viewportCenter();
    const node = createFileNode({ x: snap8(center.x - 180), y: snap8(center.y - 120), width: 420, height: 300, file: path });
    state.canvas.nodes.push(node);
    state.meta.nodesMeta[node.id] = { role: "frameless-media" };
    recomputeDetective();
    renderAll();
    commitHistory();
    persistSoon();
    toast("已插入文件卡，双击可看全文");
  }

  function applyTemplate(mode) {
    const tpl = buildSixZoneTemplate(state.canvas);
    if (mode === "reset") {
      state.canvas = { nodes: [], edges: [] };
      state.meta = reconcileMeta(state.canvas, {});
    }
    state.canvas.nodes.push(...tpl.nodes);
    state.canvas.edges.push(...tpl.edges);
    Object.assign(state.meta.nodesMeta, tpl.meta.nodesMeta);
    Object.assign(state.meta.edgesMeta, tpl.meta.edgesMeta);
    state.selected.clear();
    recomputeDetective();
    renderAll();
    initialView();
    commitHistory();
    persistSoon(120);
  }

  function addEdge(from, to, fromSide, toSide) {
    const edge = createEdge({
      fromNode: from.id,
      toNode: to.id,
      fromSide,
      toSide,
      toEnd: "arrow",
      label: "",
    });
    state.canvas.edges.push(edge);
    state.meta.edgesMeta[edge.id] = { route: state.routeMode };
    state.linkFrom = null;
    recomputeDetective();
    renderAll();
    commitHistory();
    persistSoon();
    toast(state.routeMode === "curve" ? "已连联想弧线" : "已连主线折线");
  }

  function handleLinkClick(id) {
    const node = getNode(state.canvas, id);
    if (!node || node.type === "group") return;
    if (!state.linkFrom) {
      state.linkFrom = id;
      toast("已选起点，再点一张卡完成连线");
      renderSelection();
      return;
    }
    if (state.linkFrom === id) {
      state.linkFrom = null;
      renderSelection();
      toast("已取消起点");
      return;
    }
    const from = getNode(state.canvas, state.linkFrom);
    if (!from) {
      state.linkFrom = id;
      renderSelection();
      return;
    }
    const sides = autoSides(from, node);
    addEdge(from, node, sides.fromSide, sides.toSide);
  }

  // —— 交互：拖端口连线 ——

  function startPortLink(event, nodeId, side) {
    const node = getNode(state.canvas, nodeId);
    if (!node || node.type === "group") return;
    event.preventDefault();
    event.stopPropagation();
    state.linkFrom = nodeId;
    renderSelection();
    const start = portPointOf(node, side);
    const line = dom.previewLine;
    line.setAttribute("d", `M ${start.x} ${start.y} L ${start.x} ${start.y}`);

    const update = (clientX, clientY) => {
      const p = toCanvas(clientX, clientY);
      line.setAttribute("d", `M ${start.x} ${start.y} L ${p.x} ${p.y}`);
    };

    const onMove = (e) => update(e.clientX, e.clientY);

    const onUp = (e) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      line.setAttribute("d", "");
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const portEl = hit && hit.closest ? hit.closest(".port") : null;
      const hostEl = portEl ? portEl.closest(".node") : (hit && hit.closest ? hit.closest(".node") : null);
      const targetId = hostEl ? hostEl.dataset.nodeId : "";
      const target = targetId ? getNode(state.canvas, targetId) : null;
      if (!target || target.type === "group" || target.id === nodeId) {
        state.linkFrom = null;
        renderSelection();
        return;
      }
      const auto = autoSides(node, target);
      const toSide = portEl && portEl.dataset.side ? portEl.dataset.side : auto.toSide;
      addEdge(node, target, side, toSide);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // —— 交互：拖动、框选、平移、建框、画笔 ——

  function startNodeDrag(event, id) {
    const start = { x: event.clientX, y: event.clientY };
    const node = getNode(state.canvas, id);
    if (!node) return;

    if (!state.selected.has(id)) {
      if (!event.shiftKey) state.selected.clear();
      state.selected.add(id);
    } else if (event.shiftKey) {
      state.selected.delete(id);
      renderSelection();
      return;
    }
    renderSelection();

    const participants = new Map();
    for (const sid of state.selected) {
      const n = getNode(state.canvas, sid);
      if (!n) continue;
      participants.set(n.id, { x: n.x, y: n.y });
      if (n.type === "group") {
        for (const child of nodesInGroup(state.canvas, n.id)) {
          if (!participants.has(child.id)) participants.set(child.id, { x: child.x, y: child.y });
        }
      }
    }

    const onMove = (e) => {
      const dx = (e.clientX - start.x) / state.scale;
      const dy = (e.clientY - start.y) / state.scale;
      for (const [nodeId, origin] of participants) {
        const target = getNode(state.canvas, nodeId);
        if (!target) continue;
        target.x = snap8(origin.x + dx, e.altKey);
        target.y = snap8(origin.y + dy, e.altKey);
        const el = dom.nodeLayer.querySelector(`[data-node-id="${nodeId}"]`)
          || dom.groupLayer.querySelector(`[data-node-id="${nodeId}"]`);
        if (el) {
          el.style.left = `${target.x}px`;
          el.style.top = `${target.y}px`;
        }
      }
      renderEdges();
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      renderAll();
      commitHistory();
      persistSoon();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  /** 拖动分区框：按住头部带卡走，按住框边只挪框。 */
  function startGroupDrag(event, id, { withChildren }) {
    const group = getNode(state.canvas, id);
    if (!group) return;
    state.selected = new Set([id]);
    renderSelection();
    const start = { x: event.clientX, y: event.clientY };
    const participants = new Map([[id, { x: group.x, y: group.y }]]);
    if (withChildren) {
      for (const child of nodesInGroup(state.canvas, id)) participants.set(child.id, { x: child.x, y: child.y });
    }

    const onMove = (e) => {
      const dx = (e.clientX - start.x) / state.scale;
      const dy = (e.clientY - start.y) / state.scale;
      for (const [nodeId, origin] of participants) {
        const target = getNode(state.canvas, nodeId);
        if (!target) continue;
        target.x = snap8(origin.x + dx, e.altKey);
        target.y = snap8(origin.y + dy, e.altKey);
        const el = dom.groupLayer.querySelector(`[data-node-id="${nodeId}"]`)
          || dom.nodeLayer.querySelector(`[data-node-id="${nodeId}"]`);
        if (el) {
          el.style.left = `${target.x}px`;
          el.style.top = `${target.y}px`;
        }
      }
      renderEdges();
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      renderAll();
      commitHistory();
      persistSoon();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startGroupResize(event, id) {
    const group = getNode(state.canvas, id);
    if (!group) return;
    state.selected = new Set([id]);
    renderSelection();
    const start = { x: event.clientX, y: event.clientY, width: group.width, height: group.height };

    const onMove = (e) => {
      const dx = (e.clientX - start.x) / state.scale;
      const dy = (e.clientY - start.y) / state.scale;
      group.width = Math.max(200, snap8(start.width + dx, e.altKey));
      group.height = Math.max(140, snap8(start.height + dy, e.altKey));
      const el = dom.groupLayer.querySelector(`[data-node-id="${id}"]`);
      if (el) {
        el.style.width = `${group.width}px`;
        el.style.height = `${group.height}px`;
      }
      renderEdges();
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      renderAll();
      commitHistory();
      persistSoon();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startPan(event) {
    const start = { x: event.clientX, y: event.clientY, tx: state.tx, ty: state.ty };
    const onMove = (e) => {
      state.tx = start.tx + (e.clientX - start.x);
      state.ty = start.ty + (e.clientY - start.y);
      applyTransform();
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startMarquee(event) {
    const origin = toCanvas(event.clientX, event.clientY);
    const rect = dom.viewport.getBoundingClientRect();
    const startX = event.clientX - rect.left;
    const startY = event.clientY - rect.top;
    dom.marquee.hidden = false;

    const onMove = (e) => {
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      const left = Math.min(startX, curX);
      const top = Math.min(startY, curY);
      dom.marquee.style.left = `${left}px`;
      dom.marquee.style.top = `${top}px`;
      dom.marquee.style.width = `${Math.abs(curX - startX)}px`;
      dom.marquee.style.height = `${Math.abs(curY - startY)}px`;
    };

    const onUp = (e) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      dom.marquee.hidden = true;
      const end = toCanvas(e.clientX, e.clientY);
      const box = {
        x: Math.min(origin.x, end.x),
        y: Math.min(origin.y, end.y),
        width: Math.abs(end.x - origin.x),
        height: Math.abs(end.y - origin.y),
      };
      if (box.width >= 4 || box.height >= 4) {
        const hits = nodesInRect(state.canvas, box, { includeGroups: true });
        if (!e.shiftKey) state.selected.clear();
        for (const n of hits) state.selected.add(n.id);
      } else if (!e.shiftKey) {
        state.selected.clear();
      }
      // 框选完成就收手，别把用户一直卡在框选模式。
      if (state.tool === "marquee") state.tool = "select";
      renderSelection();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  /** 拖拉建框：在空白处按住拖出矩形，松手落一个新分组。 */
  function startGroupDraw(event) {
    const rect = dom.viewport.getBoundingClientRect();
    const origin = toCanvas(event.clientX, event.clientY);
    const startX = event.clientX - rect.left;
    const startY = event.clientY - rect.top;
    dom.marquee.hidden = false;

    const onMove = (e) => {
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      dom.marquee.style.left = `${Math.min(startX, curX)}px`;
      dom.marquee.style.top = `${Math.min(startY, curY)}px`;
      dom.marquee.style.width = `${Math.abs(curX - startX)}px`;
      dom.marquee.style.height = `${Math.abs(curY - startY)}px`;
    };

    const onUp = (e) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      dom.marquee.hidden = true;
      const end = toCanvas(e.clientX, e.clientY);
      let width = Math.abs(end.x - origin.x);
      let height = Math.abs(end.y - origin.y);
      let x = Math.min(origin.x, end.x);
      let y = Math.min(origin.y, end.y);
      if (width < 200 || height < 140) {
        width = 620;
        height = 420;
        x = origin.x;
        y = origin.y;
      }
      const node = createGroupNode({
        x: snap8(x), y: snap8(y),
        width: Math.max(200, snap8(width)),
        height: Math.max(140, snap8(height)),
        label: "新分区",
      });
      state.canvas.nodes.push(node);
      state.selected = new Set([node.id]);
      state.tool = "select";
      recomputeDetective();
      renderAll();
      commitHistory();
      persistSoon();
      toast("分组框已建好，双击标题条可改名");
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function startInk(event) {
    const points = [];
    const first = toCanvas(event.clientX, event.clientY);
    points.push([first.x, first.y]);
    state.draftPoints = points;
    renderAnnotations();

    const onMove = (e) => {
      const p = toCanvas(e.clientX, e.clientY);
      points.push([p.x, p.y]);
      state.draftPoints = points;
      renderAnnotations();
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      state.draftPoints = null;
      if (points.length < 3) {
        renderAnnotations();
        return;
      }
      const stroke = {
        id: newId(),
        color: state.pen.color,
        width: state.pen.width,
        opacity: state.pen.opacity,
        points,
      };
      state.meta.annotations.push(stroke);
      const xs = points.map((p) => p[0]);
      const ys = points.map((p) => p[1]);
      state.lastStrokeBox = {
        x: Math.min(...xs), y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      };
      renderAnnotations();
      commitHistory();
      persistSoon();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function showPenActions() {
    const widthChips = PEN_WIDTHS.map((item) => h("button", {
      class: `pen-chip${state.pen.width === item.width ? " active" : ""}`,
      title: `${item.label} ${item.width}px`,
      onclick: () => {
        state.pen.width = item.width;
        state.pen.opacity = item.opacity;
        showPenActions();
      },
    }, item.label));

    const colorDots = PEN_COLORS.map((item) => h("button", {
      class: `pen-dot${state.pen.color === item.color ? " active" : ""}`,
      title: item.label,
      style: { background: item.color },
      onclick: () => {
        state.pen.color = item.color;
        showPenActions();
      },
    }));

    showPopover([
      h("div", { class: "param-row" },
        h("span", { class: "param-label" }, "粗细"),
        h("div", { class: "pen-chips" }, ...widthChips)),
      h("div", { class: "param-row" },
        h("span", { class: "param-label" }, "颜色"),
        h("div", { class: "pen-chips" }, ...colorDots)),
      h("div", { class: "param-row" },
        h("span", { class: "param-label" }, "笔迹"),
        h("span", { class: "param-value" }, `${state.meta.annotations.length} 条`)),
      h("div", { class: "param-actions" },
        h("button", { class: "param-btn danger", onclick: () => {
          state.meta.annotations = [];
          state.lastStrokeBox = null;
          hidePopover();
          renderAnnotations();
          commitHistory();
          persistSoon();
        } }, "清空笔迹"),
        h("button", { class: "param-btn primary", onclick: () => {
          const box = state.lastStrokeBox;
          hidePopover();
          if (!box) { toast("先画一圈再圈选"); return; }
          const hits = nodesInRect(state.canvas, box, { includeGroups: false });
          if (!hits.length) { toast("圈里没有卡片"); return; }
          state.selected = new Set(hits.map((n) => n.id));
          renderSelection();
          bringToAi();
        } }, "圈选周边卡带给 AI")),
    ]);
  }

  // —— 文件与目录 ——

  function toggleFileMenu(force) {
    const next = typeof force === "boolean" ? force : dom.fileMenu.hidden;
    dom.fileMenu.hidden = !next;
    if (next) refreshFileMenu();
  }

  async function refreshFileMenu() {
    dom.canvasList.replaceChildren(h("li", { class: "canvas-empty" }, "读取中…"));
    if (!bridge.isConnected) {
      dom.canvasList.replaceChildren(h("li", { class: "canvas-empty" }, "独立预览读不到工作区，请从宿主打开画布"));
      return;
    }
    try {
      const res = await bridge.listCanvases();
      const list = (res && res.canvases) || [];
      dom.canvasList.replaceChildren();
      if (!list.length) {
        dom.canvasList.append(h("li", { class: "canvas-empty" }, "工作区还没有 .canvas"));
        return;
      }
      for (const item of list) {
        const current = item.path === state.canvasPath;
        dom.canvasList.append(h("li", {},
          h("button", {
            class: `canvas-item${current ? " current" : ""}`,
            onclick: () => switchCanvas(item.path),
          },
            h("span", { class: "canvas-name" }, item.name),
            h("span", { class: "canvas-meta" }, current ? "当前" : `${Math.max(1, Math.round(item.bytes / 1024))} KB`))));
      }
    } catch (err) {
      dom.canvasList.replaceChildren(h("li", { class: "canvas-empty" }, `读取失败：${err.message || err}`));
    }
  }

  async function switchCanvas(path) {
    if (!path || path === state.canvasPath) { toggleFileMenu(false); return; }
    try {
      await persist();
      const res = await bridge.loadCanvas(path);
      if (!res || !res.canvas) throw new Error("返回内容为空");
      state.loadedOnce = false;
      setData(res, { keepView: false });
      hideConflict();
      toggleFileMenu(false);
      toast(`已切到 ${fileTitle(path)}`);
    } catch (err) {
      toast(`切换失败：${err.message || err}`);
    }
  }

  async function createCanvas() {
    const raw = dom.newCanvasName.value.trim();
    if (!raw) { toast("先给新画布起个名字"); return; }
    const name = (/\.canvas$/i.test(raw) ? raw : `${raw}.canvas`).replace(/[\\/:*?"<>|]/g, "-");
    try {
      const listed = await bridge.listCanvases().catch(() => ({ canvases: [] }));
      const exists = ((listed && listed.canvases) || []).some((item) => item.path === name);
      if (exists) { toast("同名画布已存在，换个名字"); return; }
      await bridge.saveCanvas({
        canvasPath: name,
        canvas: { nodes: [], edges: [] },
        meta: reconcileMeta({ nodes: [], edges: [] }, {}),
      });
      const res = await bridge.loadCanvas(name);
      state.loadedOnce = false;
      setData(res, { keepView: false });
      dom.newCanvasName.value = "";
      toggleFileMenu(false);
      toast(`已新建 ${name}`);
    } catch (err) {
      toast(`新建失败：${err.message || err}`);
    }
  }

  async function exportCanvas() {
    const name = fileTitle(state.canvasPath || "画布.canvas").replace(/\.canvas$/i, "") + ".canvas";
    const text = `${JSON.stringify(cleanStandardCanvas(state.canvas), null, 2)}\n`;
    try {
      const ok = await bridge.downloadFile(name, text, "application/json");
      toast(ok ? `已导出 ${name}` : "宿主拒绝了下载请求");
    } catch (err) {
      toast(`导出失败：${err.message || err}`);
    }
  }

  async function openVaultFolder() {
    if (!bridge.isConnected) { toast("独立预览读不到工作区目录"); return; }
    try {
      const res = await bridge.openVaultFolder();
      toast(res && res.opened ? "已在资源管理器打开工作区" : `工作区路径：${(res && res.folder) || "未知"}`);
    } catch (err) {
      toast(`打开失败：${err.message || err}`);
    }
  }

  // —— 文件拖入 ——

  function kindOfFile(file) {
    const type = String(file.type || "");
    const name = String(file.name || "");
    if (/^image\//.test(type) || IMAGE_EXT.test(name)) return "image";
    if (/^video\//.test(type) || VIDEO_EXT.test(name)) return "video";
    if (/^text\//.test(type) || TEXT_EXT.test(name)) return "text";
    return "";
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error(`${file.name} 读取失败`));
      reader.readAsDataURL(file);
    });
  }

  function dropNode(filePath, kind, point, index) {
    const offset = index * 24;
    const width = 420;
    const height = kind === "video" ? 260 : 300;
    const node = createFileNode({
      x: snap8(point.x + offset),
      y: snap8(point.y + offset),
      width,
      height,
      file: filePath,
    });
    state.canvas.nodes.push(node);
    state.meta.nodesMeta[node.id] = { role: kind === "image" ? "frameless-media" : "card" };
    state.selected = new Set([node.id]);
    recomputeDetective();
    renderAll();
    commitHistory();
    persistSoon(200);
    toast(kind === "video" ? "短视频已放进画布，可直接播放" : `已导入 ${fileTitle(filePath)}`);
  }

  async function importDroppedFile(file, point, index) {
    const kind = kindOfFile(file);
    if (!kind) {
      toast(`不支持的文件：${file.name}（只收图片 / .md / .mp4）`, 3000);
      return;
    }
    const limit = DROP_LIMIT_MB[kind];
    if (file.size > limit * 1024 * 1024) {
      toast(`${file.name} 超过 ${limit} MiB 上限，请先压缩`, 3000);
      return;
    }
    if (!bridge.isConnected) {
      toast("独立预览无法写入工作区，请从宿主里打开画布", 3000);
      return;
    }
    try {
      const base64 = await fileToBase64(file);
      const res = await bridge.importAsset({
        filename: file.name,
        mimeType: file.type || "",
        base64,
        canvasPath: state.canvasPath,
      });
      if (!res || !res.filePath) throw new Error("服务端没有返回落盘路径");
      dropNode(res.filePath, kind, point, index);
    } catch (err) {
      toast(`导入失败：${err.message || err}`, 3200);
    }
  }

  function bindDrop() {
    let depth = 0;
    dom.viewport.addEventListener("dragenter", (event) => {
      const types = Array.from((event.dataTransfer && event.dataTransfer.types) || []);
      if (!types.includes("Files")) return;
      depth += 1;
      dom.dropHint.hidden = false;
    });
    dom.viewport.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    dom.viewport.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (!depth) dom.dropHint.hidden = true;
    });
    dom.viewport.addEventListener("drop", (event) => {
      event.preventDefault();
      depth = 0;
      dom.dropHint.hidden = true;
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      if (!files.length) return;
      const point = toCanvas(event.clientX, event.clientY);
      files.forEach((file, index) => { importDroppedFile(file, point, index); });
    });
  }

  // —— AI 协同 ——

  function selectionPayload() {
    const picked = (state.canvas.nodes || []).filter((n) => state.selected.has(n.id));
    const items = picked.map((n) => ({
      id: n.id,
      type: n.type,
      role: roleOf(n.id),
      title: n.type === "group" ? n.label : firstLine(n.text) || fileTitle(n.file),
      text: n.type === "text" ? String(n.text || "") : "",
      file: n.file || "",
      x: n.x, y: n.y, width: n.width, height: n.height,
    }));
    return items;
  }

  async function bringToAi() {
    const items = selectionPayload();
    if (!items.length) { toast("先选中至少一张卡"); return; }
    const lines = items.map((it, i) => `${i + 1}. [${it.role}] ${it.title}${it.text ? `：${it.text.slice(0, 120).replace(/\s+/g, " ")}` : ""}`);
    const summary = `画布（${state.canvasPath || "未命名"}）选中 ${items.length} 张：\n${lines.join("\n")}\n请只在这几张卡的范围内做增量修改，不要重排整张画布。`;
    if (!bridge.canUpdateContext()) { toast("当前宿主体不支持传上下文"); return; }
    const ok = await bridge.sendSelectionToContext(summary, { canvasPath: state.canvasPath, nodes: items });
    toast(ok ? "已带入选中的卡片" : "宿主拒绝了本次上下文");
  }

  async function askAi() {
    const items = selectionPayload();
    if (!items.length) { toast("先选中至少一张卡"); return; }
    const titles = items.map((it) => `「${it.title}」`).join("、");
    if (!bridge.canMessage()) { toast("当前界面不支持直接发消息"); return; }
    const ok = await bridge.askAiAboutSelection(`请针对画布上的 ${titles} 提出最多 3 个收敛追问，帮我把判断压到可行动。`);
    if (!ok) toast("消息未送出");
  }

  // —— 搭建界面 ——

  function buildDock() {
    dom.dock.replaceChildren();
    for (const item of DOCK_ITEMS) {
      const btn = h("button", {
        class: "dock-btn",
        title: item.title,
        "aria-label": item.title,
        dataset: { tool: item.id },
        onclick: (e) => dockAction(item.id, e.currentTarget),
      }, svgIcon(item.path));
      if (item.id === "detective") {
        btn.append(h("span", { class: "detective-dot" }));
        dom.detectiveDot = btn.querySelector(".detective-dot");
      }
      dom.dock.append(btn);
    }
  }

  function dockAction(id, anchor) {
    switch (id) {
      case "select": {
        state.tool = state.tool === "marquee" ? "select" : "marquee";
        toast(state.tool === "marquee" ? "框选模式：拖出一块区域选多张卡" : "选择模式：按住 Shift 也可框选");
        applyTransform();
        updateHudState();
        break;
      }
      case "card": {
        openEditor(draftCard(), { isNew: true, role: "card" });
        break;
      }
      case "title-file": {
        const pathInput = h("input", { class: "param-input", placeholder: "如 图.png 或 笔记.md" });
        showPopover([
          h("div", { class: "param-row" }, h("span", { class: "param-label" }, "无框"), h("button", {
            class: "param-btn",
            onclick: () => {
              hidePopover();
              openEditor(draftTitle(), { isNew: true, role: "frameless-title" });
            },
          }, "新建无框大标题")),
          h("div", { class: "param-row" }, h("span", { class: "param-label" }, "文件"), pathInput),
          h("div", { class: "param-actions" }, h("button", {
            class: "param-btn primary",
            onclick: () => {
              const value = pathInput.value.trim();
              if (!value) { toast("先填工作区相对路径"); return; }
              hidePopover();
              insertFile(value);
            },
          }, "插入文件 / 图片")),
        ]);
        pathInput.focus();
        break;
      }
      case "group": {
        state.tool = state.tool === "draw-group" ? "select" : "draw-group";
        toast(state.tool === "draw-group" ? "在空白处按住拖出一个分组框" : "已退出建框");
        applyTransform();
        updateHudState();
        break;
      }
      case "link": {
        state.tool = state.tool === "link" ? "select" : "link";
        if (state.tool !== "link") state.linkFrom = null;
        const routeBtn = h("button", { class: "param-btn" }, state.routeMode === "curve" ? "联想弧线" : "主线折线");
        routeBtn.addEventListener("click", () => {
          state.routeMode = state.routeMode === "curve" ? "ortho" : "curve";
          routeBtn.textContent = state.routeMode === "curve" ? "联想弧线" : "主线折线";
        });
        showPopover([
          h("div", { class: "param-row" }, h("span", { class: "param-label" }, "线路"), routeBtn),
          h("div", { class: "param-row" }, h("span", { class: "param-label" }, "提示"), h("span", { class: "param-value" }, "点卡 A 再点卡 B")),
        ]);
        renderSelection();
        updateHudState();
        break;
      }
      case "pen": {
        state.tool = state.tool === "pen" ? "select" : "pen";
        if (state.tool === "pen") showPenActions();
        else hidePopover();
        applyTransform();
        updateHudState();
        break;
      }
      case "template": {
        showPopover([
          h("div", { class: "param-row" }, h("span", { class: "param-label" }, "骨架"), h("span", { class: "param-value" }, "G0 + 区 1~区 5")),
          h("div", { class: "param-actions" },
            h("button", { class: "param-btn", onclick: () => { hidePopover(); applyTemplate("append"); } }, "在旁边铺开"),
            h("button", { class: "param-btn primary", onclick: () => { hidePopover(); applyTemplate("reset"); } }, "清空后重铺")),
        ]);
        break;
      }
      case "detective": {
        dom.detectiveDrawer.hidden = !dom.detectiveDrawer.hidden;
        if (!dom.detectiveDrawer.hidden) renderDetective();
        break;
      }
      default:
        break;
    }
    if (anchor) anchor.blur();
  }

  function bind() {
    // 节点：端口拉线 / 拖动 / 双击
    dom.nodeLayer.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (state.tool === "pen") return;
      if (event.target.closest("video")) return;
      const el = event.target.closest(".node");
      if (!el) return;
      const portEl = event.target.closest(".port");
      if (portEl) {
        startPortLink(event, el.dataset.nodeId, portEl.dataset.side);
        return;
      }
      event.preventDefault();
      if (state.tool === "link") {
        handleLinkClick(el.dataset.nodeId);
        return;
      }
      startNodeDrag(event, el.dataset.nodeId);
    });

    dom.nodeLayer.addEventListener("dblclick", (event) => {
      const el = event.target.closest(".node");
      if (!el) return;
      openEditor(el.dataset.nodeId);
    });

    // 分组：只有头部 / 框边 / 手柄吃事件，框内空白交给视口
    dom.groupLayer.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (state.tool === "pen") return;
      const el = event.target.closest(".node");
      if (!el) return;
      const id = el.dataset.nodeId;
      if (event.target.closest(".align-btn")) return;
      if (event.target.closest(".group-resize")) {
        event.preventDefault();
        startGroupResize(event, id);
        return;
      }
      if (event.target.closest(".group-header")) {
        event.preventDefault();
        startGroupDrag(event, id, { withChildren: true });
        return;
      }
      if (event.target.closest(".group-edge")) {
        event.preventDefault();
        startGroupDrag(event, id, { withChildren: false });
      }
    });

    dom.groupLayer.addEventListener("dblclick", (event) => {
      const header = event.target.closest(".group-header");
      if (!header) return;
      const el = header.closest(".node");
      if (!el) return;
      const node = getNode(state.canvas, el.dataset.nodeId);
      if (!node) return;
      const input = h("input", { class: "param-input", maxlength: "40", value: node.label || "" });
      showPopover([
        h("div", { class: "param-row" }, h("span", { class: "param-label" }, "分区名"), input),
        h("div", { class: "param-actions" }, h("button", {
          class: "param-btn primary",
          onclick: () => {
            node.label = input.value.trim().slice(0, 40);
            hidePopover();
            recomputeDetective();
            renderAll();
            commitHistory();
            persistSoon();
          },
        }, "改名")),
      ]);
      input.focus();
      input.select();
    });

    // 视口：建框 / 画笔 / 框选 / 平移
    dom.viewport.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (event.target.closest(".node") || event.target.closest(".edge-label")) return;
      if (state.tool === "pen") {
        event.preventDefault();
        startInk(event);
        return;
      }
      if (state.tool === "draw-group") {
        event.preventDefault();
        startGroupDraw(event);
        return;
      }
      if (state.tool === "marquee" || event.shiftKey) {
        event.preventDefault();
        startMarquee(event);
        return;
      }
      hidePopover();
      toggleFileMenu(false);
      state.selected.clear();
      state.linkFrom = null;
      renderSelection();
      startPan(event);
    });

    dom.viewport.addEventListener("wheel", (event) => {
      event.preventDefault();
      const rect = dom.viewport.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const cx = (mx - state.tx) / state.scale;
      const cy = (my - state.ty) / state.scale;
      const factor = event.deltaY > 0 ? 0.92 : 1.08;
      state.scale = Math.max(0.2, Math.min(2.4, state.scale * factor));
      state.tx = mx - cx * state.scale;
      state.ty = my - cy * state.scale;
      applyTransform();
    }, { passive: false });

    dom.viewport.addEventListener("pointerdown", hidePopover, true);
    bindDrop();

    // 顶栏
    dom.btnDrawer.addEventListener("click", () => {
      dom.frameDrawer.hidden = !dom.frameDrawer.hidden;
      toggleFileMenu(false);
      if (!dom.frameDrawer.hidden) renderDrawer();
    });
    dom.btnDrawerClose.addEventListener("click", () => { dom.frameDrawer.hidden = true; });
    dom.btnFit.addEventListener("click", fitView);
    dom.btnTheme.addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = state.theme;
      dom.themeLabel.textContent = state.theme === "dark" ? "日" : "夜";
      dom.btnTheme.title = state.theme === "dark" ? "切回日间" : "切到夜间";
    });
    dom.btnBring.addEventListener("click", bringToAi);
    dom.btnAsk.addEventListener("click", askAi);
    dom.btnReload.addEventListener("click", reloadLatest);
    dom.saveStatus.addEventListener("click", () => { persist(); });
    dom.btnFiles.addEventListener("click", () => toggleFileMenu());
    dom.fileMenuClose.addEventListener("click", () => toggleFileMenu(false));
    dom.btnCreateCanvas.addEventListener("click", createCanvas);
    dom.btnExportCanvas.addEventListener("click", exportCanvas);
    dom.btnOpenFolder.addEventListener("click", openVaultFolder);

    // 编辑弹窗
    dom.editorSave.addEventListener("click", saveEditor);
    dom.editorCancel.addEventListener("click", closeEditor);
    dom.editorClose.addEventListener("click", closeEditor);
    dom.editor.addEventListener("pointerdown", (event) => {
      if (event.target === dom.editor) closeEditor();
    });
    for (const btn of dom.roleButtons) {
      btn.addEventListener("click", () => {
        for (const other of dom.roleButtons) other.classList.toggle("active", other === btn);
      });
    }
    dom.editorText.addEventListener("input", updateEditorHint);

    dom.detectiveClose.addEventListener("click", () => { dom.detectiveDrawer.hidden = true; });
    dom.btnHighlightAll.addEventListener("click", () => {
      const snap = state.detective;
      if (!snap) return;
      const ids = new Set();
      for (const a of snap.alerts || []) for (const id of a.nodeIds || []) ids.add(id);
      highlight(Array.from(ids));
    });
    dom.btnAskOverload.addEventListener("click", async () => {
      const snap = state.detective;
      if (!snap) return;
      const ids = new Set();
      for (const a of snap.alerts || []) for (const id of a.nodeIds || []) ids.add(id);
      state.selected = ids;
      renderSelection();
      if (!ids.size) { toast("没有可圈选的红线卡片"); return; }
      await bringToAi();
    });

    window.addEventListener("keydown", (event) => {
      const active = document.activeElement;
      const tag = (active && active.tagName) || "";
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || Boolean(active && active.isContentEditable);
      const mod = event.ctrlKey || event.metaKey;

      if (mod && !typing) {
        const key = String(event.key || "").toLowerCase();
        if (key === "z") {
          event.preventDefault();
          if (event.shiftKey) redo(); else undo();
          return;
        }
        if (key === "y") {
          event.preventDefault();
          redo();
          return;
        }
        if (key === "s") {
          event.preventDefault();
          persist();
          return;
        }
      }

      if (event.key === "Escape") {
        closeEditor();
        hidePopover();
        toggleFileMenu(false);
        dom.detectiveDrawer.hidden = true;
        dom.frameDrawer.hidden = true;
        state.linkFrom = null;
        if (state.tool !== "select") { state.tool = "select"; applyTransform(); updateHudState(); }
        renderSelection();
      }
      if ((event.key === "Delete" || event.key === "Backspace") && state.selected.size && !typing) {
        const ids = Array.from(state.selected);
        removeNodes(state.canvas, ids);
        for (const id of ids) delete state.meta.nodesMeta[id];
        state.selected.clear();
        recomputeDetective();
        renderAll();
        commitHistory();
        persistSoon();
      }
    });
  }

  function cacheDom(root) {
    const q = (id) => root.querySelector(`#${id}`);
    dom.root = root;
    dom.viewport = q("viewport");
    dom.stage = q("stage");
    dom.groupLayer = q("group-layer");
    dom.edgeLayer = q("edge-layer");
    dom.edgeLabelLayer = q("edge-label-layer");
    dom.nodeLayer = q("node-layer");
    dom.inkLayer = q("ink-layer");
    dom.previewLine = q("link-preview-line");
    dom.marquee = q("marquee");
    dom.dropHint = q("drop-hint");
    dom.dock = q("dock");
    dom.paramPop = q("param-pop");
    dom.toast = q("toast");
    dom.frameDrawer = q("frame-drawer");
    dom.frameList = q("frame-list");
    dom.btnDrawer = q("btn-drawer");
    dom.btnDrawerClose = q("btn-drawer-close");
    dom.zoomReadout = q("zoom-readout");
    dom.saveStatus = q("save-status");
    dom.btnFiles = q("btn-files");
    dom.fileMenu = q("file-menu");
    dom.fileMenuClose = q("file-menu-close");
    dom.canvasList = q("canvas-list");
    dom.newCanvasName = q("new-canvas-name");
    dom.btnCreateCanvas = q("btn-create-canvas");
    dom.btnExportCanvas = q("btn-export-canvas");
    dom.btnOpenFolder = q("btn-open-folder");
    dom.btnFit = q("btn-fit");
    dom.btnTheme = q("btn-theme");
    dom.themeLabel = q("theme-label");
    dom.btnBring = q("btn-bring");
    dom.btnAsk = q("btn-ask");
    dom.conflictBar = q("conflict-bar");
    dom.conflictText = q("conflict-text");
    dom.btnReload = q("btn-reload");
    dom.editor = q("editor");
    dom.editorTitle = q("editor-title");
    dom.editorMeta = q("editor-meta");
    dom.editorHint = q("editor-hint");
    dom.editorText = q("editor-text");
    dom.editorPreview = q("editor-preview");
    dom.editorSave = q("editor-save");
    dom.editorCancel = q("editor-cancel");
    dom.editorClose = q("editor-close");
    dom.roleButtons = Array.from(root.querySelectorAll(".role-btn"));
    dom.detectiveDrawer = q("detective-drawer");
    dom.detectiveDot = null;
    dom.metricList = q("metric-list");
    dom.alertList = q("alert-list");
    dom.questionList = q("question-list");
    dom.detectiveClose = q("detective-close");
    dom.btnHighlightAll = q("btn-highlight-all");
    dom.btnAskOverload = q("btn-ask-overload");
  }

  function mount(root) {
    cacheDom(root);
    buildDock();
    bind();
    document.documentElement.dataset.theme = state.theme;
    state.detective = { alerts: [], questions: [], metrics: [] };
    renderAll();
    resetHistory();
    setSaveStatus(bridge.isConnected ? "saved" : "offline");
    updateHudState();
  }

  function handleToolResult(params) {
    const sc = (params && params.structuredContent) || {};
    const hasCanvas = sc.canvas && Array.isArray(sc.canvas.nodes);
    const raw = sc.initialData || (hasCanvas ? sc : null);
    if (raw) {
      setData({
        canvasPath: sc.canvasPath || raw.canvasPath,
        canvas: raw.canvas || raw,
        meta: raw.meta || sc.meta,
        mtimeMs: raw.mtimeMs == null ? sc.mtimeMs : raw.mtimeMs,
      }, { keepView: state.loadedOnce });
    }
    if (Array.isArray(sc.aiHighlightIds) && sc.aiHighlightIds.length) {
      if (raw) {
        highlight(sc.aiHighlightIds);
      } else {
        // 模型只回增量结果：先重拉磁盘版画布，再在新版上亮定位框。
        const ids = sc.aiHighlightIds.slice();
        bridge.loadCanvas(sc.canvasPath || state.canvasPath)
          .then((res) => {
            setData(res, { keepView: true });
            highlight(ids);
          })
          .catch((err) => toast(`刷新画布失败：${err.message || err}`));
      }
    }
    if (sc.conflict) {
      state.conflict = sc;
      showConflict(sc);
    }
  }

  function handleToolInput(args) {
    if (!args || !args.canvasPath) return;
    // 只是提示，不打断当前视图，等 toolresult 回来再整体替换。
    toast(`正在打开 ${fileTitle(args.canvasPath)}`, 1200);
  }

  return {
    mount,
    setData,
    handleToolResult,
    handleToolInput,
    highlight,
    toast,
    countSelected: () => state.selected.size,
    summary: () => makeSummary(state.canvas),
    undo,
    redo,
  };
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
} from "@xyflow/react";
import { analyzeCanvas } from "../core/detective.js";
import { buildAnchorSeed, buildSixZoneTemplate, snap8 } from "../core/layout.js";
import { createEmptyMeta, newId } from "../core/canvas-store.js";
import {
  estimateHeight,
  sideOfHandle,
  sourceHandleId,
  targetHandleId,
  titleOf,
  toCanvas,
  toFlowEdges,
  toFlowNodes,
} from "./canvas-model.js";
import { CanvasCtx } from "./api.js";
import { applyTheme, readTheme } from "./theme.js";
import { CardNode } from "./CardNode.jsx";
import { MediaNode } from "./MediaNode.jsx";
import { BlueprintNode } from "./BlueprintNode.jsx";
import { FrameNode } from "./FrameNode.jsx";
import { PillEdge } from "./PillEdge.jsx";
import { TopLeft, TopRight } from "./Chrome.jsx";
import { Dock } from "./Dock.jsx";
import { FileMenu } from "./FileMenu.jsx";
import { DetectivePop } from "./DetectivePop.jsx";
import { DraftDrawer } from "./DraftDrawer.jsx";
import { PERMISSION_LABEL } from "./labels.js";

const NODE_TYPES = { card: CardNode, media: MediaNode, blueprint: BlueprintNode, frame: FrameNode };
const EDGE_TYPES = { pill: PillEdge };
const SAVE_DEBOUNCE_MS = 700;

function clone(value) {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

function baseName(canvasPath) {
  const raw = String(canvasPath || "未命名.canvas").split("/").pop() || "未命名.canvas";
  return raw.replace(/\.canvas$/i, "");
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("读文件失败"));
    reader.readAsDataURL(file);
  });
}

export function App({ bridge }) {
  return (
    <ReactFlowProvider>
      <Workbench bridge={bridge} />
    </ReactFlowProvider>
  );
}

function Workbench({ bridge }) {
  const flowInstance = useReactFlow();
  const fitRef = useRef(flowInstance);
  fitRef.current = flowInstance;
  const projectRef = useRef(flowInstance);
  projectRef.current = flowInstance;

  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [meta, setMeta] = useState(() => createEmptyMeta());
  const [docInfo, setDocInfo] = useState({ canvasPath: "", mtimeMs: 0 });
  const [mode, setMode] = useState("boot");
  const [saveState, setSaveState] = useState("synced");
  const [theme, setTheme] = useState(() => readTheme());
  const [tool, setTool] = useState("select");
  const [zoomPct, setZoomPct] = useState(100);
  const [toast, setToast] = useState("");
  const [conflictPath, setConflictPath] = useState("");
  const [showFiles, setShowFiles] = useState(false);
  const [canvases, setCanvases] = useState([]);
  const [showDetective, setShowDetective] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [histTick, setHistTick] = useState(0);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const metaRef = useRef(meta);
  const docRef = useRef(docInfo);
  const modeRef = useRef(mode);
  const flowWrapRef = useRef(null);
  const savingRef = useRef(false);
  const saveTimer = useRef(null);
  const toastTimer = useRef(null);
  const zoomRef = useRef(100);
  const bootLoadedRef = useRef(false);
  const undoRef = useRef([]);
  const redoRef = useRef([]);

  nodesRef.current = nodes;
  edgesRef.current = edges;
  metaRef.current = meta;
  docRef.current = docInfo;
  modeRef.current = mode;

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  function notify(message) {
    setToast(String(message || ""));
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2800);
  }

  function snapshot() {
    return {
      nodes: clone(nodesRef.current),
      edges: clone(edgesRef.current),
      meta: clone(metaRef.current),
    };
  }

  function pushHistory() {
    const stack = undoRef.current;
    stack.push(snapshot());
    if (stack.length > 40) stack.shift();
    redoRef.current = [];
    setHistTick((n) => n + 1);
  }

  function restore(state) {
    setNodes(state.nodes);
    setEdges(state.edges);
    setMeta(state.meta);
  }

  function undo() {
    if (!undoRef.current.length) return;
    redoRef.current.push(snapshot());
    restore(undoRef.current.pop());
    setHistTick((n) => n + 1);
    markDirty();
  }

  function redo() {
    if (!redoRef.current.length) return;
    undoRef.current.push(snapshot());
    restore(redoRef.current.pop());
    setHistTick((n) => n + 1);
    markDirty();
  }

  async function saveNow() {
    if (modeRef.current !== "live") return;
    const doc = docRef.current;
    if (!doc.canvasPath) return;
    while (savingRef.current) {
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    savingRef.current = true;
    setSaveState("saving");
    try {
      const result = await bridge.saveCanvas({
        canvasPath: doc.canvasPath,
        canvas: toCanvas(nodesRef.current, edgesRef.current),
        meta: metaRef.current,
        expectedMtimeMs: doc.mtimeMs,
      });
      if (result && result.conflict) {
        setConflictPath(result.conflictPath || "");
        setSaveState("conflict");
        return;
      }
      if (result && result.saved) {
        const next = { ...doc, mtimeMs: Number(result.mtimeMs) || doc.mtimeMs };
        docRef.current = next;
        setDocInfo(next);
        setSaveState("synced");
      }
    } catch (err) {
      setSaveState("dirty");
      notify(`写盘失败：${err && err.message ? err.message : err}`);
    } finally {
      savingRef.current = false;
    }
  }

  function scheduleSave(delay = SAVE_DEBOUNCE_MS) {
    if (modeRef.current !== "live") return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveNow();
    }, delay);
  }

  function markDirty() {
    if (modeRef.current !== "live") return;
    setSaveState("dirty");
    scheduleSave();
  }

  function applyLocal(canvasObj, metaObj, canvasPath) {
    setMeta(metaObj);
    setNodes(toFlowNodes(canvasObj, metaObj));
    setEdges(toFlowEdges(canvasObj, metaObj));
    docRef.current = { canvasPath, mtimeMs: 0 };
    setDocInfo(docRef.current);
    setConflictPath("");
  }

  function requestFit(delay = 90) {
    setTimeout(() => {
      fitRef.current?.fitView({ padding: 0.3, duration: 0, maxZoom: 1 });
    }, delay);
  }

  // 单锚点起手：不居中摆一块孤岛，而是把视线落回左上，右边留白等卡片长出来。
  function requestHome(delay = 90) {
    setTimeout(() => {
      const inst = fitRef.current;
      if (!inst) return;
      if (window.innerWidth >= 900) inst.setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 0 });
      else inst.fitView({ padding: 0.14, duration: 0, maxZoom: 1 });
    }, delay);
  }

  function applyLoad(result, options = {}) {
    const rawCanvas = (result && result.canvas) || { nodes: [], edges: [] };
    let nextMeta = result && result.meta && typeof result.meta === "object"
      ? result.meta
      : createEmptyMeta();
    if (!nextMeta.nodesMeta) nextMeta.nodesMeta = {};
    if (!nextMeta.edgesMeta) nextMeta.edgesMeta = {};
    if (!Array.isArray(nextMeta.proposals)) nextMeta.proposals = [];

    let canvasObj = rawCanvas;
    let seeded = false;
    if (!Array.isArray(canvasObj.nodes) || canvasObj.nodes.length === 0) {
      // 起手铁律：空白画布只出 1 张偏左问题锚点卡，绝不默认铺六分区。
      const seed = buildAnchorSeed();
      canvasObj = { nodes: seed.nodes, edges: [] };
      nextMeta = seed.meta;
      seeded = true;
    }

    const nextDoc = {
      canvasPath: (result && result.canvasPath) || docRef.current.canvasPath,
      mtimeMs: Number(result && result.mtimeMs) || 0,
    };
    docRef.current = nextDoc;
    setDocInfo(nextDoc);
    setMeta(nextMeta);
    setNodes(toFlowNodes(canvasObj, nextMeta));
    setEdges(toFlowEdges(canvasObj, nextMeta));
    setConflictPath("");
    setSaveState("synced");
    setMode("live");
    if (!options.keepHistory) {
      undoRef.current = [];
      redoRef.current = [];
      setHistTick((n) => n + 1);
    }
    requestFit();
    if (seeded) {
      // 单锚点起手要落盘：这是新建画布的唯一默认内容。
      requestHome(120);
      setTimeout(() => saveNow(), 60);
    }
  }

  async function loadCanvas(canvasPath) {
    const result = await bridge.loadCanvas(canvasPath);
    applyLoad(result);
    setShowFiles(false);
  }

  function selectNode(nodeId) {
    setNodes((prev) => prev.map((node) => ({ ...node, selected: node.id === nodeId })));
    fitRef.current?.fitView({ nodes: [{ id: nodeId }], duration: 340, padding: 1.6, maxZoom: 1.15 });
  }

  function focusNodes(ids) {
    const list = (ids || []).filter(Boolean).map((id) => ({ id }));
    setNodes((prev) => prev.map((node) => ({ ...node, selected: list.some((item) => item.id === node.id) })));
    if (list.length) {
      fitRef.current?.fitView({ nodes: list, duration: 360, padding: 1.2, maxZoom: 1.1 });
    }
  }

  async function resolveProposal(proposalId, decision) {
    const proposal = (metaRef.current.proposals || []).find((item) => item.id === proposalId);
    if (!proposal) return;
    if (modeRef.current !== "live") {
      pushHistory();
      if (decision === "accept") {
        setNodes((prev) => prev.map((node) => (
          node.id === proposal.targetNodeId
            ? { ...node, data: { ...node.data, text: proposal.afterText, proposal: null } }
            : node
        )));
      } else {
        setNodes((prev) => prev.map((node) => (
          node.id === proposal.targetNodeId ? { ...node, data: { ...node.data, proposal: null } } : node
        )));
      }
      setMeta((prev) => ({ ...prev, proposals: prev.proposals.filter((item) => item.id !== proposalId) }));
      notify(decision === "accept" ? "已印入（独立预览不写盘）" : "已掀开，原卡未动");
      return;
    }
    try {
      await saveNow();
      const result = await bridge.applyLayoutOps({
        canvasPath: docRef.current.canvasPath,
        expectedMtimeMs: docRef.current.mtimeMs,
        ops: [{ op: "resolveProposal", proposalId, decision }],
      });
      if (result && result.saved) {
        docRef.current = { ...docRef.current, mtimeMs: Number(result.mtimeMs) || docRef.current.mtimeMs };
        setDocInfo(docRef.current);
        const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
        applyLoad(fresh, { keepHistory: true });
        notify(decision === "accept" ? "提案已印入，卡片正文已落盘" : "已掀开：原卡一字未动");
      }
    } catch (err) {
      notify(`提案处理失败：${err && err.message ? err.message : err}`);
    }
  }

  async function setPermission(target) {
    if (metaRef.current.permissionMode === target) return;
    pushHistory();
    setMeta((prev) => ({ ...prev, permissionMode: target }));
    if (modeRef.current !== "live") {
      notify(`权限切到「${PERMISSION_LABEL[target]}」（独立预览不写盘）`);
      return;
    }
    try {
      const result = await bridge.applyLayoutOps({
        canvasPath: docRef.current.canvasPath,
        expectedMtimeMs: docRef.current.mtimeMs,
        actor: "human",
        ops: [{ op: "setPermission", mode: target }],
      });
      if (result && result.saved) {
        docRef.current = {
          ...docRef.current,
          mtimeMs: Number(result.mtimeMs) || docRef.current.mtimeMs,
        };
        setDocInfo(docRef.current);
        setMeta((prev) => ({ ...prev, permissionMode: result.permissionMode || target }));
        setSaveState("synced");
        notify(`权限切到「${PERMISSION_LABEL[result.permissionMode || target]}」`);
      }
    } catch (err) {
      notify(`切档失败：${err && err.message ? err.message : err}`);
    }
  }

  function updateText(nodeId, text) {
    pushHistory();
    setNodes((prev) => prev.map((node) => {
      if (node.id !== nodeId) return node;
      const width = Number(node.width || node.style?.width) || 360;
      const height = estimateHeight(text, width);
      return { ...node, data: { ...node.data, text }, style: { ...node.style, height }, height };
    }));
    markDirty();
  }

  function toggleLock(nodeId) {
    const entry = (metaRef.current.nodesMeta || {})[nodeId] || {};
    const nextLocked = !entry.locked;
    pushHistory();
    setNodes((prev) => prev.map((node) => (
      node.id === nodeId ? { ...node, data: { ...node.data, locked: nextLocked } } : node
    )));
    setMeta((prev) => ({
      ...prev,
      nodesMeta: { ...prev.nodesMeta, [nodeId]: { ...(prev.nodesMeta[nodeId] || {}), locked: nextLocked } },
    }));
    markDirty();
    notify(nextLocked ? "已锁定：AI 物理改不动这张卡" : "已解锁：AI 可以提案改它了");
  }

  function updateEdgeLabel(edgeId, label) {
    pushHistory();
    setEdges((prev) => prev.map((edge) => (
      edge.id === edgeId ? { ...edge, data: { ...edge.data, label } } : edge
    )));
    markDirty();
  }

  async function readAsset(filePath) {
    if (modeRef.current !== "live") return null;
    try {
      return await bridge.readVaultAsset(filePath);
    } catch {
      return null;
    }
  }

  function addCard(flowPos, role = "card") {
    const id = newId();
    const pos = flowPos || { x: 120, y: 120 };
    pushHistory();
    setNodes((prev) => [...prev, {
      id,
      type: "card",
      position: { x: snap8(pos.x), y: snap8(pos.y) },
      style: { width: 320, height: 180 },
      data: { text: "### 新卡\n\n- 一句话结论写第一行", role, locked: false, proposal: null },
    }]);
    setMeta((prev) => ({
      ...prev,
      nodesMeta: { ...prev.nodesMeta, [id]: { role, locked: false, archiveTier: "open" } },
    }));
    markDirty();
    setTimeout(() => selectNode(id), 60);
  }

  function addGroup(flowPos) {
    const id = newId();
    const pos = flowPos || { x: 80, y: 80 };
    pushHistory();
    setNodes((prev) => [...prev, {
      id,
      type: "frame",
      position: { x: snap8(pos.x), y: snap8(pos.y) },
      style: { width: 520, height: 420 },
      draggable: false,
      selectable: false,
      data: { label: "过程 01｜草稿", folded: false },
    }]);
    setMeta((prev) => ({
      ...prev,
      nodesMeta: { ...prev.nodesMeta, [id]: { archiveTier: "open" } },
    }));
    markDirty();
    notify("分组画框已放好：把草稿卡拖进去就行");
  }

  function addSixZone(flowPos) {
    const base = toCanvas(nodesRef.current, edgesRef.current);
    if (flowPos) {
      const offsetX = snap8(flowPos.x);
      const offsetY = snap8(flowPos.y);
      for (const node of base.nodes) {
        node.x = snap8(node.x + offsetX);
        node.y = snap8(node.y + offsetY);
      }
    }
    const template = buildSixZoneTemplate(base);
    pushHistory();
    setNodes((prev) => [...prev, ...toFlowNodes({ nodes: template.nodes, edges: [] }, template.meta)]);
    setEdges((prev) => [...prev, ...toFlowEdges({ nodes: [], edges: template.edges }, template.meta)]);
    setMeta((prev) => ({
      ...prev,
      nodesMeta: { ...prev.nodesMeta, ...template.meta.nodesMeta },
      edgesMeta: { ...prev.edgesMeta, ...template.meta.edgesMeta },
    }));
    markDirty();
    notify("六分区骨架已按需铺开：它是选项，不是默认起手");
    requestFit(120);
  }

  async function importDropped(file, flowPos) {
    if (modeRef.current !== "live") {
      notify("独立预览：拖入素材要等接上宿主才会落盘");
      return;
    }
    try {
      const base64 = await fileToBase64(file);
      const imported = await bridge.importAsset({
        filename: file.name,
        mimeType: file.type || "",
        base64,
        canvasPath: docRef.current.canvasPath,
      });
      if (!imported || !imported.filePath) throw new Error("导入没有返回路径");
      if (imported.kind === "image" || imported.kind === "video") {
        const id = newId();
        pushHistory();
        setNodes((prev) => [...prev, {
          id,
          type: "media",
          position: { x: snap8(flowPos.x), y: snap8(flowPos.y) },
          style: { width: 360, height: 260 },
          data: { file: imported.filePath, role: "frameless-media", caption: imported.filePath.split("/").pop(), locked: false },
        }]);
        setMeta((prev) => ({
          ...prev,
          nodesMeta: { ...prev.nodesMeta, [id]: { role: "frameless-media", archiveTier: "open" } },
        }));
      } else {
        const textRes = await bridge.readVaultAsset(imported.filePath);
        const text = String((textRes && textRes.text) || "").slice(0, 900);
        const id = newId();
        pushHistory();
        setNodes((prev) => [...prev, {
          id,
          type: "card",
          position: { x: snap8(flowPos.x), y: snap8(flowPos.y) },
          style: { width: 360, height: estimateHeight(text, 360) },
          data: { text, role: "fact", locked: false, proposal: null },
        }]);
        setMeta((prev) => ({
          ...prev,
          nodesMeta: { ...prev.nodesMeta, [id]: { role: "fact", archiveTier: "open" } },
        }));
      }
      markDirty();
      notify(`已导入 ${imported.filePath}`);
    } catch (err) {
      notify(`导入失败：${err && err.message ? err.message : err}`);
    }
  }

  async function unfold(nodeId) {
    if (modeRef.current !== "live") {
      setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, hidden: false } : node)));
      setMeta((prev) => ({
        ...prev,
        nodesMeta: { ...prev.nodesMeta, [nodeId]: { ...(prev.nodesMeta[nodeId] || {}), archiveTier: "open" } },
      }));
      return;
    }
    try {
      const result = await bridge.applyLayoutOps({
        canvasPath: docRef.current.canvasPath,
        expectedMtimeMs: docRef.current.mtimeMs,
        actor: "human",
        ops: [{ op: "unfold", nodeIds: [nodeId] }],
      });
      if (result && result.saved) {
        docRef.current = { ...docRef.current, mtimeMs: Number(result.mtimeMs) || docRef.current.mtimeMs };
        setDocInfo(docRef.current);
        const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
        applyLoad(fresh, { keepHistory: true });
        notify("已从抽屉展开回主视野");
      }
    } catch (err) {
      notify(`展开失败：${err && err.message ? err.message : err}`);
    }
  }

  async function exportCanvas() {
    try {
      const canvasObj = toCanvas(nodesRef.current, edgesRef.current);
      const name = `${baseName(docRef.current.canvasPath)}.canvas`;
      await bridge.downloadFile(name, `${JSON.stringify(canvasObj, null, 2)}\n`);
      notify(`已导出 ${name}`);
    } catch (err) {
      notify(`导出失败：${err && err.message ? err.message : err}`);
    }
  }

  async function openFolder() {
    try {
      await bridge.openVaultFolder();
    } catch (err) {
      notify(`打开文件夹失败：${err && err.message ? err.message : err}`);
    }
  }

  async function createCanvas(rawName) {
    const name = rawName.replace(/\.canvas$/i, "").trim();
    if (!name) return;
    const canvasPath = `${name}.canvas`;
    try {
      await bridge.applyLayoutOps({
        canvasPath,
        actor: "human",
        ops: [{
          op: "addCard",
          id: newId(),
          role: "anchor",
          x: 80,
          y: 80,
          width: 380,
          height: 180,
          text: `### ${name}\n\n- 现在卡住的具体现象：\n- 做到什么程度算解决：`,
        }],
      });
      const fresh = await bridge.loadCanvas(canvasPath);
      applyLoad(fresh);
      setShowFiles(false);
      notify(`已新建 ${canvasPath}`);
    } catch (err) {
      notify(`新建失败：${err && err.message ? err.message : err}`);
    }
  }

  async function openFiles() {
    setShowFiles((open) => !open);
    if (modeRef.current !== "live") return;
    try {
      const result = await bridge.listCanvases();
      setCanvases((result && result.canvases) || []);
    } catch (err) {
      notify(`列画布失败：${err && err.message ? err.message : err}`);
    }
  }

  async function reloadLatest() {
    if (modeRef.current !== "live") return;
    try {
      const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
      applyLoad(fresh, { keepHistory: true });
      notify("已重载磁盘最新画布");
    } catch (err) {
      notify(`重载失败：${err && err.message ? err.message : err}`);
    }
  }

  function applyToolResult(params) {
    const sc = (params && params.structuredContent) || {};
    const hasCanvas = sc.canvas && Array.isArray(sc.canvas.nodes);
    const raw = sc.initialData || (hasCanvas ? sc : null);
    if (raw) {
      applyLoad({
        canvasPath: sc.canvasPath || raw.canvasPath,
        canvas: raw.canvas || raw,
        meta: raw.meta || sc.meta,
        mtimeMs: raw.mtimeMs == null ? sc.mtimeMs : raw.mtimeMs,
      });
      return;
    }
    const touched = Array.isArray(sc.aiHighlightIds) && sc.aiHighlightIds.length;
    if (touched || sc.saved || typeof sc.mtimeMs === "number") {
      (async () => {
        try {
          const fresh = await bridge.loadCanvas(sc.canvasPath || docRef.current.canvasPath);
          applyLoad(fresh, { keepHistory: true });
          if (touched) {
            focusNodes(sc.aiHighlightIds);
            notify(`AI 刚动过 ${sc.aiHighlightIds.length} 张卡，已刷新并定位`);
          }
        } catch (err) {
          notify(`刷新失败：${err && err.message ? err.message : err}`);
        }
      })();
    }
  }

  // —— 画布交互 ——
  function onNodesChange(changes) {
    setNodes((prev) => applyNodeChanges(changes, prev));
    const dirty = changes.some((change) => (
      change.type === "remove"
      || (change.type === "position" && change.dragging === false)
    ));
    if (dirty) markDirty();
  }

  function onEdgesChange(changes) {
    setEdges((prev) => applyEdgeChanges(changes, prev));
    if (changes.some((change) => change.type === "remove")) markDirty();
  }

  function onConnect(connection) {
    if (!connection || !connection.source || !connection.target) return;
    const id = newId();
    pushHistory();
    setEdges((prev) => [...prev, {
      id,
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle || sourceHandleId(sideOfHandle(connection.sourceHandle, "right")),
      targetHandle: connection.targetHandle || targetHandleId(sideOfHandle(connection.targetHandle, "left")),
      type: "pill",
      markerEnd: "url(#cmv-arrow)",
      data: { label: "关系", route: "ortho", strength: "solid" },
    }]);
    markDirty();
  }

  function onMove(_, viewport) {
    const wrap = flowWrapRef.current;
    if (wrap) wrap.classList.toggle("zoom-far", viewport.zoom < 0.8);
    const pct = Math.round(viewport.zoom * 100);
    if (pct !== zoomRef.current) {
      zoomRef.current = pct;
      setZoomPct(pct);
    }
  }

  function onPaneContextMenu(event) {
    event.preventDefault();
    const pos = projectRef.current
      ? projectRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      : { x: 120, y: 120 };
    setCtxMenu({ x: event.clientX, y: event.clientY, flow: pos });
  }

  function onFlowDoubleClick(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (!String(target.className || "").includes("react-flow__pane")) return;
    const pos = projectRef.current
      ? projectRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      : { x: 120, y: 120 };
    addCard(pos);
  }

  // —— 启动与宿主消息 ——
  useEffect(() => {
    let cancelled = false;
    bridge.onToolInput = (args) => {
      if (args && args.canvasPath) notify(`正在打开 ${args.canvasPath}`);
    };
    bridge.onToolResult = (params) => applyToolResult(params);
    bridge.onStatus = (message) => {
      if (message && !message.includes("已连接宿主")) notify(message);
    };
    bridge.onHostContext = () => {
      /* 宿主给的主题只作参考：本机手动选过的昼夜优先级更高，已持久化。 */
    };

    (async () => {
      const connected = await bridge.connect();
      if (cancelled) return;
      if (!connected) {
        const params = new URLSearchParams(location.search);
        if (params.get("fixture") === "all") {
          mountFixture();
          return;
        }
        const seed = buildAnchorSeed();
        applyLocal({ nodes: seed.nodes, edges: seed.edges }, seed.meta, "演示画布.canvas");
        setMode("standalone");
        setSaveState("standalone");
        requestHome();
        if (params.has("demo")) notify("演示模式：单锚点起手，独立预览不写盘");
        else notify("独立预览模式：未连接宿主，可看可改但不写盘");
        return;
      }
      setTimeout(async () => {
        if (bootLoadedRef.current) return;
        try {
          const result = await bridge.loadCanvas();
          bootLoadedRef.current = true;
          applyLoad(result);
        } catch (err) {
          notify(`读取画布失败：${err && err.message ? err.message : err}`);
        }
      }, 1500);
    })();

    return () => {
      cancelled = true;
      clearTimeout(saveTimer.current);
      clearTimeout(toastTimer.current);
    };
    // 只在挂载时接线一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // —— 快捷键与拖入 ——
  useEffect(() => {
    const onKeyDown = (event) => {
      const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : "";
      const editing = tag === "input" || tag === "textarea" || (event.target && event.target.isContentEditable);
      if (editing) return;
      const meta = event.metaKey || event.ctrlKey;
      if (!meta) return;
      if (event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((event.key.toLowerCase() === "z" && event.shiftKey) || event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      }
    };
    const onDragOver = (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (event) => {
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      if (!files.length) return;
      event.preventDefault();
      const pos = projectRef.current
        ? projectRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY })
        : { x: 160, y: 160 };
      files.forEach((file) => importDropped(file, pos));
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ctxMenu) return undefined;
    const close = () => setCtxMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [ctxMenu]);

  // —— 自检夹具：只在 ?fixture=all 时挂载，用来在无头浏览器里看四类节点 ——
  function mountFixture() {
    const anchor = buildAnchorSeed("今晚只跑通一条路径：画布能存能读", ["拖卡能存", "提案能印入"]);
    const anchorId = anchor.nodes[0].id;
    const decisionId = "fix-decision";
    const mediaId = "fix-media";
    const blueprintId = "fix-blueprint";
    const groupId = "fix-group";
    const canvasObj = {
      nodes: [
        ...anchor.nodes,
        { id: groupId, type: "group", x: 460, y: 40, width: 520, height: 420, label: "过程 01｜草稿" },
        { id: decisionId, type: "text", x: 500, y: 90, width: 320, height: 180, text: "### 先定：今晚只跑通一条真实路径\n\n- 推荐：先做端到端最小可用版\n- 代价：附录推到明天" },
        { id: mediaId, type: "file", x: 80, y: 320, width: 340, height: 240, file: "assets/演示截图.png" },
        {
          id: blueprintId,
          type: "text",
          x: 880,
          y: 90,
          width: 320,
          height: 240,
          text: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 140\"><rect x=\"14\" y=\"14\" width=\"70\" height=\"40\" fill=\"none\"/><rect x=\"116\" y=\"86\" width=\"70\" height=\"40\" fill=\"none\"/><path d=\"M84 34h20v72h12\" fill=\"none\"/><circle cx=\"104\" cy=\"34\" r=\"2.4\"/></svg>",
        },
      ],
      edges: [
        { id: "fix-e1", fromNode: anchorId, toNode: decisionId, fromSide: "right", toSide: "left", toEnd: "arrow", label: "推出判断" },
        { id: "fix-e2", fromNode: decisionId, toNode: blueprintId, fromSide: "right", toSide: "left", toEnd: "arrow", label: "画成骨架", color: "" },
      ],
    };
    const metaObj = createEmptyMeta();
    metaObj.nodesMeta = {
      [anchorId]: { role: "anchor", locked: false, archiveTier: "open" },
      [groupId]: { archiveTier: "open" },
      [decisionId]: { role: "decision", frontierStatus: "frontier", recommended: true, archiveTier: "open" },
      [mediaId]: { role: "frameless-media", archiveTier: "open" },
      [blueprintId]: { role: "frameless-media", archiveTier: "open" },
    };
    metaObj.edgesMeta = {
      "fix-e1": { route: "ortho" },
      "fix-e2": { route: "ortho" },
    };
    metaObj.proposals = [{
      id: "fix-proposal",
      targetNodeId: decisionId,
      kind: "rewrite",
      summary: "把结论收紧一句",
      beforeText: "### 先定：今晚只跑通一条真实路径\n\n- 推荐：先做端到端最小可用版\n- 代价：附录推到明天",
      afterText: "### 先定：今晚只跑通一条真实路径\n\n- 推荐：先做端到端最小可用版\n- 代价：附录推到明天上午",
      createdAt: new Date().toISOString(),
      origin: { kind: "ai", ref: "fixture" },
    }];
    applyLocal(canvasObj, metaObj, "夹具画布.canvas");
    setMode("standalone");
    setSaveState("standalone");
    requestFit();
    notify("自检夹具：四类节点已挂上（独立预览）");
  }

  const api = useRef(null);
  if (!api.current) {
    api.current = {
      notify,
      updateText,
      toggleLock,
      updateEdgeLabel,
      resolveProposal,
      readAsset,
      setPermission,
      focusNodes,
      selectNode,
    };
  }

  const detective = useMemo(() => {
    if (!showDetective) return { alerts: [], questions: [] };
    const canvasObj = toCanvas(nodes, edges);
    const result = analyzeCanvas(canvasObj, {}, meta);
    return { alerts: result.snapshot.alerts, questions: result.questions };
  }, [showDetective, nodes, edges, meta]);

  const drawerItems = useMemo(() => {
    const nodesMeta = meta.nodesMeta || {};
    const items = [];
    for (const node of nodes) {
      const entry = nodesMeta[node.id] || {};
      if (entry.archiveTier !== "half") continue;
      if (node.type === "frame") {
        const count = nodes.filter((other) => (nodesMeta[other.id] || {}).foldedGroupId === node.id).length;
        items.push({ id: node.id, kind: "group", label: node.data?.label || "分组", count });
      } else {
        items.push({
          id: node.id,
          kind: "card",
          label: titleOf(node.data?.text || node.data?.file || "") || "草稿",
          count: 0,
        });
      }
    }
    return items;
  }, [nodes, meta]);

  const canvasName = useMemo(() => baseName(docInfo.canvasPath), [docInfo.canvasPath]);

  const anchorQuestion = useMemo(() => {
    const nodesMeta = meta.nodesMeta || {};
    const node = nodes.find((item) => item.type !== "frame" && (nodesMeta[item.id] || {}).role === "anchor");
    if (!node) return "还没有问题锚点：双击空白处先写清这轮要解决什么";
    return titleOf(node.data?.text || "") || "问题锚点（还没写字）";
  }, [nodes, meta]);

  const pendingCount = (meta.proposals || []).length;
  const live = mode === "live";

  return (
    <CanvasCtx.Provider value={api.current}>
      <div className="stage" aria-hidden="true" />
      <div className="stage-grain" aria-hidden="true" />

      <div className="flow-wrap" ref={flowWrapRef} onDoubleClick={onFlowDoubleClick}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onMove={onMove}
          onPaneContextMenu={onPaneContextMenu}
          panOnDrag={tool === "pan"}
          selectionOnDrag={tool === "select"}
          zoomOnDoubleClick={false}
          minZoom={0.2}
          maxZoom={2}
          fitView={false}
          proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{ type: "pill" }}
          deleteKeyCode={["Backspace", "Delete"]}
        >
          <svg className="svg-defs" width="0" height="0" aria-hidden="true">
            <defs>
              <marker id="cmv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" fill="var(--rule)" />
              </marker>
            </defs>
          </svg>
        </ReactFlow>
      </div>

      <TopLeft
        canvasName={canvasName}
        anchorQuestion={anchorQuestion}
        saveState={mode === "boot" ? "saving" : saveState}
        onBack={() => notify("多页主页将在块 04/05 接入：现在先在第 3 页把这轮问题跑通")}
        onOpenFiles={openFiles}
        onSaveNow={() => {
          if (!live) {
            notify("独立预览：没有宿主可写盘");
            return;
          }
          scheduleSave(0);
        }}
      />

      <TopRight
        permissionMode={meta.permissionMode || "smart_guard"}
        onPermission={setPermission}
        pendingCount={pendingCount}
        onLocateProposal={() => {
          const proposal = (metaRef.current.proposals || [])[0];
          if (!proposal) return;
          selectNode(proposal.targetNodeId);
          notify("已飞到待审提案卡：点「● 印入」才落盘");
        }}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
        onClose={() => notify("收口成知识卡片：解决什么 / 怎么做 / 适用边界三字段由你手写，块 03 接入完整收口")}
      />

      <Dock
        tool={tool}
        onTool={setTool}
        onAddCard={() => addCard(projectRef.current
          ? projectRef.current.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
          : { x: 160, y: 160 })}
        onAddGroup={() => addGroup(projectRef.current
          ? projectRef.current.screenToFlowPosition({ x: window.innerWidth / 2 - 260, y: window.innerHeight / 2 - 200 })
          : { x: 120, y: 120 })}
        onFit={() => fitRef.current?.fitView({ padding: 0.3, duration: 300 })}
        zoomPct={zoomPct}
        onResetZoom={() => fitRef.current?.zoomTo(1, { duration: 220 })}
        canUndo={undoRef.current.length > 0}
        canRedo={redoRef.current.length > 0}
        onUndo={undo}
        onRedo={redo}
        detectiveOpen={showDetective}
        onToggleDetective={() => setShowDetective((open) => !open)}
      />

      {showFiles ? (
        <FileMenu
          canvases={canvases}
          currentPath={docInfo.canvasPath}
          live={live}
          onCreate={createCanvas}
          onSwitch={loadCanvas}
          onExport={exportCanvas}
          onOpenFolder={openFolder}
          onClose={() => setShowFiles(false)}
        />
      ) : null}

      {showDetective ? (
        <DetectivePop
          alerts={detective.alerts}
          questions={detective.questions}
          onFocus={focusNodes}
          onClose={() => setShowDetective(false)}
        />
      ) : null}

      <DraftDrawer
        open={showDrawer}
        items={drawerItems}
        onToggle={() => setShowDrawer((open) => !open)}
        onUnfold={unfold}
        onFocus={(id) => selectNode(id)}
      />

      {ctxMenu ? (
        <div
          className="panel ctx-menu"
          style={{ left: Math.min(ctxMenu.x, window.innerWidth - 210), top: Math.min(ctxMenu.y, window.innerHeight - 160) }}
          onClick={(event) => event.stopPropagation()}
          role="menu"
        >
          <button type="button" className="ctx-item" onClick={() => { addCard(ctxMenu.flow); setCtxMenu(null); }}>
            新建卡
          </button>
          <button type="button" className="ctx-item" onClick={() => { addGroup(ctxMenu.flow); setCtxMenu(null); }}>
            新建分组
          </button>
          <button type="button" className="ctx-item" onClick={() => { addSixZone(ctxMenu.flow); setCtxMenu(null); }}>
            铺一套完整骨架（六分区）
            <small>按需手动展开，不做默认起手</small>
          </button>
        </div>
      ) : null}

      {saveState === "conflict" ? (
        <div className="conflict-bar">
          <span>检测到外部修改{conflictPath ? `，已另存 ${conflictPath}` : "，原文件没有被覆盖"}</span>
          <button type="button" onClick={reloadLatest}>重新加载最新画布</button>
        </div>
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </CanvasCtx.Provider>
  );
}

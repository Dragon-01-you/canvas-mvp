import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
} from "@xyflow/react";
import { analyzeCanvas } from "../core/detective.js";
import { buildAnchorSeed, buildSixZoneTemplate, snap8 } from "../core/layout.js";
import { buildKnowledgeCardMarkdown, createEmptyMeta, newId } from "../core/canvas-store.js";
import {
  computeAncestorSpotlight,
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
import { CloseoutModal } from "./CloseoutModal.jsx";
import { PERMISSION_LABEL } from "./labels.js";
import { copyOf } from "./home-copy.js";
import { addDemoFolder } from "./home-demo.js";
import { HomePage } from "./HomePage.jsx";
import { LibraryPage } from "./LibraryPage.jsx";

const NODE_TYPES = { card: CardNode, media: MediaNode, blueprint: BlueprintNode, frame: FrameNode };
const EDGE_TYPES = { pill: PillEdge };
const SAVE_DEBOUNCE_MS = 700;
const NARROW_MAX = 540;
const DRAFT_DRAWER_LABEL = "过程 01｜草稿";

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
      <Shell bridge={bridge} />
    </ReactFlowProvider>
  );
}

const LANG_KEY = "cmv-lang";

function readLang() {
  try {
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

/**
 * 落页规则：夹具 / 演示 / 点名画布 / 480px 窄栏都直进第 3 页思考画布，
 * 其余桌面宽屏先停在玄关，让人从主题匣里挑。
 */
function initialPage() {
  try {
    const params = new URLSearchParams(location.search);
    if (params.get("page") === "home") return "home";
    if (params.has("fixture") || params.has("demo") || params.get("page") === "canvas") return "canvas";
    if (window.innerWidth <= NARROW_MAX) return "canvas";
  } catch {
    /* 读不到 URL 就按玄关落页，绝不白屏 */
  }
  return "home";
}

/** 三页外壳：page 是唯一真源，画布常驻、玄关与书匣盖在它上面。 */
function Shell({ bridge }) {
  const [page, setPage] = useState(initialPage);
  const [theme, setTheme] = useState(() => readTheme());
  const [lang, setLang] = useState(readLang);
  const [mode, setMode] = useState("boot");
  const [libraryFolder, setLibraryFolder] = useState(null);
  const [libraryNo, setLibraryNo] = useState(1);
  const wbRef = useRef(null);

  const copy = copyOf(lang);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      /* 存不了只影响下次默认语言，本轮照常切 */
    }
  }, [lang]);

  const toggleTheme = useCallback(() => {
    setTheme((current) => (current === "dark" ? "light" : "dark"));
  }, []);

  const notify = useCallback((message) => {
    if (wbRef.current && typeof wbRef.current.notify === "function") wbRef.current.notify(message);
  }, []);

  async function openCanvas(canvasPath, titleText) {
    setPage("canvas");
    const api = wbRef.current;
    if (!api) return;
    if (mode === "live") {
      try {
        await api.loadCanvas(canvasPath);
      } catch (err) {
        notify(`打开画布失败：${err && err.message ? err.message : err}`);
      }
      return;
    }
    api.openStandaloneCanvas(canvasPath, titleText);
  }

  function openLibrary(folder, folderNo) {
    setLibraryFolder(folder);
    setLibraryNo(Number(folderNo) || 1);
    setPage("library");
  }

  async function createTopic(name) {
    if (mode === "live") {
      const created = await bridge.createFolderTopic(name);
      await openCanvas(created.canvasPath, created.title);
      return created;
    }
    const title = String(name).replace(/\s+/g, " ").trim();
    const folder = {
      folderId: title,
      title,
      sealedCount: 0,
      activeCount: 1,
      latestCardTitle: title,
      items: [{
        kind: "canvas",
        title,
        path: `${title}/${title}.canvas`,
        mtimeMs: Date.now(),
        pairedCanvasPath: `${title}/${title}.canvas`,
        draftSummary: "刚起的单锚点画布：先写清谁卡住、卡在什么现象。",
      }],
    };
    addDemoFolder(folder);
    await openCanvas(folder.items[0].path, title);
    return folder;
  }

  return (
    <>
      <Workbench
        bridge={bridge}
        apiRef={wbRef}
        mode={mode}
        setMode={setMode}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={setPage}
      />
      {page === "home" ? (
        <HomePage
          bridge={bridge}
          live={mode === "live"}
          theme={theme}
          onToggleTheme={toggleTheme}
          lang={lang}
          onLang={setLang}
          onOpenLibrary={openLibrary}
          onCreateFolder={createTopic}
        />
      ) : null}
      {page === "library" ? (
        <LibraryPage
          folder={libraryFolder}
          folderNo={libraryNo}
          copy={copy}
          theme={theme}
          onToggleTheme={toggleTheme}
          lang={lang}
          onLang={setLang}
          onBack={() => setPage("home")}
          onOpenCanvas={openCanvas}
          onCreateCanvas={(payload) => {
            const api = wbRef.current;
            if (!api || typeof api.createSpecimenCanvas !== "function") return Promise.resolve();
            return api.createSpecimenCanvas(payload);
          }}
          bridge={bridge}
          live={mode === "live"}
        />
      ) : null}
    </>
  );
}

function Workbench({ bridge, apiRef, mode, setMode, theme, onToggleTheme, onNavigate }) {
  const flowInstance = useReactFlow();
  const fitRef = useRef(flowInstance);
  fitRef.current = flowInstance;
  const projectRef = useRef(flowInstance);
  projectRef.current = flowInstance;

  const [nodes, setNodes] = useState([]);
  const [edges, setEdges] = useState([]);
  const [meta, setMeta] = useState(() => createEmptyMeta());
  const [docInfo, setDocInfo] = useState({ canvasPath: "", mtimeMs: 0 });
  const [saveState, setSaveState] = useState("synced");
  const [tool, setTool] = useState("select");
  const [zoomPct, setZoomPct] = useState(100);
  const [toast, setToast] = useState("");
  const [conflictPath, setConflictPath] = useState("");
  const [showFiles, setShowFiles] = useState(false);
  const [canvases, setCanvases] = useState([]);
  const [showDetective, setShowDetective] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState("");
  const [spotlightId, setSpotlightId] = useState("");
  const [showCloseout, setShowCloseout] = useState(false);
  const [narrow, setNarrow] = useState(() => (
    typeof window !== "undefined" && window.innerWidth <= NARROW_MAX
  ));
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

  // 宿主右侧 480px 窄栏：缩放下限与全览留白都跟着屏幕走。
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth <= NARROW_MAX);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 窄栏一开一关就重排一次视野：不让 1280 的取景框卡在 480 的屏上裁掉两侧。
  const narrowSettled = useRef(false);
  useEffect(() => {
    if (!narrowSettled.current) {
      narrowSettled.current = true;
      return;
    }
    requestFit(160);
  }, [narrow]);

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

  /** 独立预览里从玄关点进来的画布：单锚点起手，纯本地演示态，不写盘。 */
  function openStandaloneCanvas(canvasPath, titleText) {
    const path = canvasPath || `${titleText || "演示画布"}.canvas`;
    const seed = buildAnchorSeed(titleText || baseName(path), []);
    applyLocal({ nodes: seed.nodes, edges: seed.edges }, seed.meta, path);
    setMode("standalone");
    setSaveState("standalone");
    requestHome();
  }

  function requestFit(delay = 90) {
    // 窄栏给更小的留白：宁可整张图缩小，也不让两侧节点被裁在屏幕外。
    const padding = window.innerWidth <= NARROW_MAX ? 0.18 : 0.3;
    setTimeout(() => {
      fitRef.current?.fitView({ padding, duration: 0, maxZoom: 1 });
    }, delay);
  }

  // 单锚点起手：不居中摆一块孤岛，而是把视线落回左上，右边留白等卡片长出来。
  function requestHome(delay = 90) {
    setTimeout(() => {
      const inst = fitRef.current;
      if (!inst) return;
      if (window.innerWidth >= 900) inst.setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 0 });
      else inst.fitView({ padding: 0.16, duration: 0, maxZoom: 1 });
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
    // 上游一改，直接下游立刻亮角标：不等人自己想起来「上面那行字变过」。
    const downstream = edgesRef.current
      .filter((edge) => edge.source === nodeId && edge.target !== nodeId)
      .map((edge) => edge.target);
    setNodes((prev) => prev.map((node) => {
      if (node.id === nodeId) {
        const width = Number(node.width || node.style?.width) || 360;
        const height = estimateHeight(text, width);
        return { ...node, data: { ...node.data, text }, style: { ...node.style, height }, height };
      }
      if (downstream.includes(node.id)) {
        return { ...node, data: { ...node.data, stale: true } };
      }
      return node;
    }));
    if (downstream.length) {
      setMeta((prev) => {
        const nodesMeta = { ...prev.nodesMeta };
        for (const id of downstream) nodesMeta[id] = { ...(nodesMeta[id] || {}), stale: true };
        return { ...prev, nodesMeta };
      });
    }
    markDirty();
  }

  /** 下游确认过上游改动：角标消失，随防抖一起落盘。 */
  function confirmStale(nodeId) {
    pushHistory();
    setNodes((prev) => prev.map((node) => (
      node.id === nodeId ? { ...node, data: { ...node.data, stale: false } } : node
    )));
    setMeta((prev) => ({
      ...prev,
      nodesMeta: { ...prev.nodesMeta, [nodeId]: { ...(prev.nodesMeta[nodeId] || {}), stale: false } },
    }));
    markDirty();
    notify("已确认这次上游改动");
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
    const node = nodesRef.current.find((item) => item.id === nodeId);
    const isGroup = node?.type === "frame";
    const childIds = isGroup
      ? nodesRef.current
        .filter((item) => (metaRef.current.nodesMeta[item.id] || {}).foldedGroupId === nodeId)
        .map((item) => item.id)
      : [];

    if (modeRef.current !== "live") {
      pushHistory();
      setNodes((prev) => prev.map((item) => {
        if (!isGroup && item.id === nodeId) return { ...item, hidden: false };
        if (isGroup && item.id === nodeId) {
          return { ...item, hidden: false, style: { ...item.style, height: 420 }, data: { ...item.data, folded: false } };
        }
        if (isGroup && childIds.includes(item.id)) return { ...item, hidden: false };
        return item;
      }));
      setMeta((prev) => {
        const nodesMeta = { ...prev.nodesMeta };
        nodesMeta[nodeId] = { ...(nodesMeta[nodeId] || {}), archiveTier: "open" };
        for (const id of childIds) {
          const entry = { ...(nodesMeta[id] || {}) };
          delete entry.foldedGroupId;
          entry.archiveTier = "open";
          nodesMeta[id] = entry;
        }
        return { ...prev, nodesMeta };
      });
      setTimeout(() => selectNode(nodeId), 60);
      return;
    }

    const ids = isGroup ? childIds : [nodeId];
    try {
      if (!ids.length) {
        // 空分组没有子卡可展开：只把强度改回展开，随后随防抖落盘。
        setNodes((prev) => prev.map((item) => (item.id === nodeId ? { ...item, hidden: false } : item)));
        setMeta((prev) => ({
          ...prev,
          nodesMeta: { ...prev.nodesMeta, [nodeId]: { ...(prev.nodesMeta[nodeId] || {}), archiveTier: "open" } },
        }));
        markDirty();
        setTimeout(() => selectNode(nodeId), 60);
        return;
      }
      const result = await bridge.applyLayoutOps({
        canvasPath: docRef.current.canvasPath,
        expectedMtimeMs: docRef.current.mtimeMs,
        actor: "human",
        ops: [{ op: "unfold", nodeIds: ids }],
      });
      if (result && result.saved) {
        docRef.current = { ...docRef.current, mtimeMs: Number(result.mtimeMs) || docRef.current.mtimeMs };
        setDocInfo(docRef.current);
        const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
        applyLoad(fresh, { keepHistory: true });
        notify("已从抽屉拿回画布");
        setTimeout(() => selectNode(nodeId), 240);
      }
    } catch (err) {
      notify(`展开失败：${err && err.message ? err.message : err}`);
    }
  }

  // —— 前沿决策、半折抽屉与聚光灯 ——

  function sizeOf(node) {
    return {
      w: Number(node.width || node.style?.width) || 0,
      h: Number(node.height || node.style?.height) || 0,
    };
  }

  /** 画在分组框里的子卡：按中心点判定，与存储层同一口径。 */
  function centerInsideBox(node, box) {
    const size = sizeOf(node);
    const cx = node.position.x + size.w / 2;
    const cy = node.position.y + size.h / 2;
    return cx >= box.position.x && cx <= box.position.x + box.w
      && cy >= box.position.y && cy <= box.position.y + box.h;
  }

  /** 现有半折抽屉分组的 id：没有就返回空串，由调用方新建一个。 */
  function drawerGroupIdOf() {
    const nodesMeta = metaRef.current.nodesMeta || {};
    const group = nodesRef.current.find((node) => (
      node.type === "frame" && (nodesMeta[node.id] || {}).archiveTier === "half"
    ));
    return group ? group.id : "";
  }

  async function decideFrontier(nodeId) {
    const entry = (metaRef.current.nodesMeta || {})[nodeId] || {};
    if (entry.locked === true) {
      notify("这张卡已经拍过板并锁上了：要重选先解锁");
      return;
    }

    if (modeRef.current !== "live") {
      pushHistory();
      const nextMeta = clone(metaRef.current);
      nextMeta.nodesMeta = {
        ...nextMeta.nodesMeta,
        [nodeId]: { ...(nextMeta.nodesMeta[nodeId] || {}), frontierStatus: "decided", locked: true },
      };
      const unlocked = [];
      for (const [id, item] of Object.entries(nextMeta.nodesMeta)) {
        if (id === nodeId || !item || item.frontierStatus !== "blocked") continue;
        const deps = Array.isArray(item.dependsOn) ? item.dependsOn : [];
        if (!deps.length) continue;
        if (!deps.every((dep) => (nextMeta.nodesMeta[dep] || {}).locked === true)) continue;
        nextMeta.nodesMeta[id] = { ...item, frontierStatus: "frontier" };
        unlocked.push(id);
      }
      setMeta(nextMeta);
      setNodes((prev) => prev.map((node) => {
        if (node.id === nodeId) {
          return { ...node, data: { ...node.data, frontierStatus: "decided", locked: true } };
        }
        if (unlocked.includes(node.id)) {
          return { ...node, data: { ...node.data, frontierStatus: "frontier" } };
        }
        return node;
      }));
      notify(unlocked.length
        ? `已拍板并锁定；下游 ${unlocked.length} 张升为待定（独立预览不写盘）`
        : "已拍板并锁定（独立预览不写盘）");
      return;
    }

    try {
      await saveNow();
      const result = await bridge.applyLayoutOps({
        canvasPath: docRef.current.canvasPath,
        expectedMtimeMs: docRef.current.mtimeMs,
        actor: "human",
        ops: [{ op: "decideFrontier", nodeId }],
      });
      if (result && result.saved) {
        docRef.current = { ...docRef.current, mtimeMs: Number(result.mtimeMs) || docRef.current.mtimeMs };
        setDocInfo(docRef.current);
        const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
        applyLoad(fresh, { keepHistory: true });
        const unlocked = (result.diff && result.diff.unlockedFrontier) || [];
        notify(unlocked.length ? `已拍板并加锁；下游 ${unlocked.length} 张升为待定` : "已拍板并加锁");
      } else if (result && result.conflict) {
        setConflictPath(result.conflictPath || "");
        setSaveState("conflict");
      }
    } catch (err) {
      notify(`拍板失败：${err && err.message ? err.message : err}`);
    }
  }

  async function rejectBranch(nodeId) {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (!node) return;
    const isGroup = node.type === "frame";

    if (modeRef.current !== "live") {
      pushHistory();
      setNodes((prev) => prev.map((item) => (
        item.id === nodeId
          ? { ...item, hidden: true, data: { ...item.data, frontierStatus: "rejected" } }
          : item
      )));
      setMeta((prev) => ({
        ...prev,
        nodesMeta: {
          ...prev.nodesMeta,
          [nodeId]: { ...(prev.nodesMeta[nodeId] || {}), frontierStatus: "rejected", archiveTier: "half" },
        },
      }));
      setShowDrawer(true);
      notify("已否掉并半折收进左下抽屉：id 还在，随时能拿回来");
      return;
    }

    try {
      await saveNow();
      const ops = [];
      let drawerId = drawerGroupIdOf();
      if (!isGroup && !drawerId) {
        drawerId = newId();
        ops.push({ op: "addGroup", id: drawerId, label: DRAFT_DRAWER_LABEL, width: 520, height: 420 });
      }
      ops.push(!isGroup && drawerId
        ? { op: "rejectBranch", nodeId, into: drawerId }
        : { op: "rejectBranch", nodeId });
      const result = await bridge.applyLayoutOps({
        canvasPath: docRef.current.canvasPath,
        expectedMtimeMs: docRef.current.mtimeMs,
        actor: "human",
        ops,
      });
      if (result && result.saved) {
        docRef.current = { ...docRef.current, mtimeMs: Number(result.mtimeMs) || docRef.current.mtimeMs };
        setDocInfo(docRef.current);
        const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
        applyLoad(fresh, { keepHistory: true });
        setShowDrawer(true);
        notify("已否掉并折进抽屉：节点 id 一个没删");
      } else if (result && result.conflict) {
        setConflictPath(result.conflictPath || "");
        setSaveState("conflict");
      }
    } catch (err) {
      notify(`否掉分支失败：${err && err.message ? err.message : err}`);
    }
  }

  async function foldNode(nodeId) {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (!node) return;
    const isGroup = node.type === "frame";
    const groupBox = isGroup
      ? { position: node.position, ...sizeOf(node) }
      : null;
    const children = isGroup
      ? nodesRef.current.filter((item) => item.type !== "frame" && item.id !== nodeId && centerInsideBox(item, groupBox))
      : [];
    const label = titleOf(node.data?.text || node.data?.label || node.data?.file || "") || "这张卡";

    if (modeRef.current !== "live") {
      pushHistory();
      setNodes((prev) => prev.map((item) => {
        if (!isGroup && item.id === nodeId) return { ...item, hidden: true };
        if (isGroup && item.id === nodeId) {
          return { ...item, hidden: true, style: { ...item.style, height: 56 }, data: { ...item.data, folded: true } };
        }
        if (isGroup && children.some((child) => child.id === item.id)) return { ...item, hidden: true };
        return item;
      }));
      setMeta((prev) => {
        const nodesMeta = { ...prev.nodesMeta };
        nodesMeta[nodeId] = { ...(nodesMeta[nodeId] || {}), archiveTier: "half" };
        if (isGroup) {
          for (const child of children) {
            nodesMeta[child.id] = { ...(nodesMeta[child.id] || {}), foldedGroupId: nodeId, archiveTier: "half" };
          }
        }
        return { ...prev, nodesMeta };
      });
      setShowDrawer(true);
      notify(`已半折收进抽屉：${label}（id 没删）`);
      return;
    }

    if (isGroup && !children.length) {
      notify("这个分组里还没有卡：先拖一张进去，再半折");
      return;
    }

    try {
      await saveNow();
      const ops = [];
      if (isGroup) {
        ops.push({ op: "fold", nodeIds: children.map((child) => child.id), into: nodeId });
      } else {
        let drawerId = drawerGroupIdOf();
        if (!drawerId) {
          drawerId = newId();
          ops.push({ op: "addGroup", id: drawerId, label: DRAFT_DRAWER_LABEL, width: 520, height: 420 });
        }
        ops.push({ op: "fold", nodeIds: [nodeId], into: drawerId });
      }
      const result = await bridge.applyLayoutOps({
        canvasPath: docRef.current.canvasPath,
        expectedMtimeMs: docRef.current.mtimeMs,
        actor: "human",
        ops,
      });
      if (result && result.saved) {
        docRef.current = { ...docRef.current, mtimeMs: Number(result.mtimeMs) || docRef.current.mtimeMs };
        setDocInfo(docRef.current);
        const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
        applyLoad(fresh, { keepHistory: true });
        setShowDrawer(true);
        notify(`已半折收进抽屉：${label}（id 没删）`);
      } else if (result && result.conflict) {
        setConflictPath(result.conflictPath || "");
        setSaveState("conflict");
      }
    } catch (err) {
      notify(`半折失败：${err && err.message ? err.message : err}`);
    }
  }

  function startSpotlight(nodeId) {
    setCtxMenu(null);
    setSpotlightId(nodeId);
    notify("聚光模式：只留问题锚点与上游链路，Esc 或点空白退出");
  }

  function spotlightTextOf(spot) {
    if (!spot) return null;
    const blocks = [];
    for (const nodeId of spot.chainIds) {
      const node = nodesRef.current.find((item) => item.id === nodeId);
      if (!node) continue;
      const text = String(node.data?.text || node.data?.label || node.data?.file || "").trim();
      if (text) blocks.push(text);
    }
    if (!blocks.length) return null;
    const head = `聚光：只带上游链路（${spot.chainIds.length} 张卡，${spot.steps} 步上游）`;
    return { head, text: [head, "", ...blocks].join("\n\n"), titles: spot.chainTitles };
  }

  async function sendSpotlightContext() {
    const payload = spotlightTextOf(spotlight);
    if (!payload) return;
    try {
      const sent = await bridge.sendSelectionToContext(payload.text, {
        mode: "spotlight",
        nodeIds: spotlight.chainIds,
        titles: payload.titles,
      });
      notify(sent
        ? `已带入 AI 上下文：${payload.titles.join(" → ")}`
        : `独立预览：本该只发送这 ${payload.titles.length} 张 —— ${payload.titles.join(" → ")}`);
    } catch (err) {
      notify(`带入上下文失败：${err && err.message ? err.message : err}`);
    }
  }

  async function askSpotlightAi() {
    const payload = spotlightTextOf(spotlight);
    if (!payload) return;
    try {
      const sent = await bridge.askAiAboutSelection(
        `${payload.text}\n\n请只就这条链路追问我：哪一步还没经真实运行验证？`,
      );
      notify(sent
        ? "已带着这条上游链路去问 AI"
        : `独立预览：本该带上这 ${payload.titles.length} 张去问 —— ${payload.titles.join(" → ")}`);
    } catch (err) {
      notify(`问 AI 失败：${err && err.message ? err.message : err}`);
    }
  }

  async function submitCloseout(payload) {
    const canvasPath = docRef.current.canvasPath;
    if (modeRef.current === "live") {
      try {
        const result = await bridge.saveKnowledgeCard({ canvasPath, ...payload });
        if (result && result.cardPath) {
          setMeta((prev) => ({
            ...prev,
            verifiedAt: result.verifiedAt,
            knowledgeCardPath: result.cardPath,
          }));
          setShowCloseout(false);
          notify(`已写入知识卡：${result.cardPath}`);
        }
      } catch (err) {
        notify(`收口失败：${err && err.message ? err.message : err}`);
      }
      return;
    }

    const archivedAt = new Date().toISOString();
    const markdown = buildKnowledgeCardMarkdown({ ...payload, sourceCanvas: canvasPath, archivedAt });
    const safeTitle = payload.title
      .replace(/[\\/:*?"<>|\s]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "知识卡";
    try {
      await bridge.downloadFile(`${safeTitle}.card.md`, markdown, "text/markdown");
      setMeta((prev) => ({
        ...prev,
        verifiedAt: archivedAt,
        knowledgeCardPath: `${safeTitle}.card.md`,
      }));
      setShowCloseout(false);
      notify(`独立预览：已导出 ${safeTitle}.card.md（没写进工作区）`);
    } catch (err) {
      notify(`导出失败：${err && err.message ? err.message : err}`);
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

  async function createCanvas(rawName, options = {}) {
    const name = String(rawName || "").replace(/\.canvas$/i, "").trim();
    if (!name) return;
    const dir = String(options.dir || "").replace(/^\/+|\/+$/g, "");
    const canvasPath = dir ? `${dir}/${name}.canvas` : `${name}.canvas`;
    const summary = String(options.summary || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const seed = [
      `### ${String(options.title || name).trim()}`,
      "",
      summary ? `- 从这张标本卡来：${summary}` : "- 现在卡住的具体现象：",
      "- 做到什么程度算解决：",
    ].join("\n");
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
          text: seed,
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

  /** 第 2 页用标本卡开画布：联机就落一张真画布，独立预览只起一张本地单锚点。 */
  async function createSpecimenCanvas(payload = {}) {
    const name = String(payload.name || payload.title || "").replace(/\.canvas$/i, "").trim();
    if (!name) return;
    const dir = String(payload.dir || "").replace(/^\/+|\/+$/g, "");
    const canvasPath = dir ? `${dir}/${name}.canvas` : `${name}.canvas`;
    if (modeRef.current !== "live") {
      onNavigate("canvas");
      openStandaloneCanvas(canvasPath, payload.title || name);
      notify(`独立预览：已按这张卡起一张「${payload.title || name}」画布（不写盘）`);
      return;
    }
    await createCanvas(name, payload);
    onNavigate("canvas");
  }

  async function openFiles() {    setShowFiles((open) => !open);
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

  function onNodeContextMenu(event, node) {
    event.preventDefault();
    setCtxMenu({
      x: event.clientX,
      y: event.clientY,
      nodeId: node.id,
      kind: node.type,
      frontier: node.data && node.data.frontierStatus === "frontier",
      recommended: Boolean(node.data && node.data.recommended),
    });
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
      // 宿主点名某张画布：直接落到第 3 页，不让人再点一次。
      if (args && args.canvasPath) {
        onNavigate("canvas");
        notify(`正在打开 ${args.canvasPath}`);
      }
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
        // 玄关已经先点开一张（或正在打开）时，别用演示锚点把它顶掉。
        if (docRef.current && docRef.current.canvasPath) {
          setMode("standalone");
          setSaveState("standalone");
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
    const onEsc = (event) => {
      if (event.key !== "Escape") return;
      const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea") return;
      setSpotlightId((current) => (current ? "" : current));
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
    window.addEventListener("keydown", onEsc);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keydown", onEsc);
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

  // —— 自检夹具：只在 ?fixture=all 时挂载，四类节点 + 一套前沿决策分支 ——
  function mountFixture() {
    const anchor = buildAnchorSeed("今晚只跑通一条路径：画布能存能读", ["拖卡能存", "提案能印入"]);
    const anchorId = anchor.nodes[0].id;
    const frontierId = "fix-frontier";
    const altId = "fix-frontier-alt";
    const blockedId = "fix-blocked";
    const mediaId = "fix-media";
    const blueprintId = "fix-blueprint";
    const groupId = "fix-group";
    const foldedId = "fix-folded";
    const canvasObj = {
      nodes: [
        ...anchor.nodes,
        { id: groupId, type: "group", x: 80, y: 300, width: 440, height: 56, label: "过程 01｜已半折草稿" },
        { id: mediaId, type: "file", x: 110, y: 340, width: 360, height: 220, file: "assets/演示截图.png" },
        {
          id: frontierId,
          type: "text",
          x: 520,
          y: 80,
          width: 340,
          height: 210,
          text: "### 先定：今晚只跑通一条真实路径\n\n- 先把端到端最小可用版跑通\n- 附录与配图都往后排",
        },
        {
          id: altId,
          type: "text",
          x: 520,
          y: 340,
          width: 340,
          height: 190,
          text: "### 另一条路：先把附录补完再跑主流程\n\n- 好处是心里有底\n- 坏处是今晚可能一条都没跑通",
        },
        {
          id: blockedId,
          type: "text",
          x: 940,
          y: 80,
          width: 320,
          height: 180,
          text: "### 等上面拍板才动手：截图比对怎么写进卡里\n\n- 真实运行截图拖进来\n- 与事前预测并排",
        },
        {
          id: blueprintId,
          type: "text",
          x: 940,
          y: 320,
          width: 320,
          height: 220,
          text: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 140\"><rect x=\"14\" y=\"14\" width=\"70\" height=\"40\" fill=\"none\"/><rect x=\"116\" y=\"86\" width=\"70\" height=\"40\" fill=\"none\"/><path d=\"M84 34h20v72h12\" fill=\"none\"/><circle cx=\"104\" cy=\"34\" r=\"2.4\"/></svg>",
        },
        {
          id: foldedId,
          type: "text",
          x: 520,
          y: 600,
          width: 320,
          height: 150,
          text: "### 早先试过的废路：先上云端同步\n\n- 光是配账号就花了一晚\n- 已半折进抽屉，id 还在",
        },
      ],
      edges: [
        { id: "fix-e1", fromNode: anchorId, toNode: frontierId, fromSide: "right", toSide: "left", toEnd: "arrow", label: "推出选择" },
        { id: "fix-e2", fromNode: anchorId, toNode: altId, fromSide: "right", toSide: "left", toEnd: "arrow", label: "另一条路" },
        { id: "fix-e3", fromNode: frontierId, toNode: blockedId, fromSide: "right", toSide: "left", toEnd: "arrow", label: "拍板后才动" },
        { id: "fix-e4", fromNode: blockedId, toNode: blueprintId, fromSide: "bottom", toSide: "top", toEnd: "arrow", label: "画成骨架" },
      ],
    };
    const metaObj = createEmptyMeta();
    metaObj.nodesMeta = {
      [anchorId]: { role: "anchor", locked: false, archiveTier: "open" },
      [groupId]: { archiveTier: "half" },
      [mediaId]: { role: "frameless-media", archiveTier: "half", foldedGroupId: groupId },
      [frontierId]: {
        role: "decision",
        frontierStatus: "frontier",
        recommended: true,
        cost: "附录与配图全部推到明天上午",
        archiveTier: "open",
      },
      [altId]: {
        role: "decision",
        frontierStatus: "frontier",
        recommended: false,
        cost: "今晚可能一条路径都没跑通",
        archiveTier: "open",
      },
      [blockedId]: {
        role: "decision",
        frontierStatus: "blocked",
        dependsOn: [frontierId],
        archiveTier: "open",
      },
      [foldedId]: { role: "draft", archiveTier: "half" },
      [blueprintId]: { role: "frameless-media", archiveTier: "open" },
    };
    metaObj.edgesMeta = {
      "fix-e1": { route: "ortho" },
      "fix-e2": { route: "ortho" },
      "fix-e3": { route: "ortho" },
      "fix-e4": { route: "ortho" },
    };
    applyLocal(canvasObj, metaObj, "夹具画布.canvas");
    setMode("standalone");
    setSaveState("standalone");
    requestFit();
    notify("自检夹具：前沿分支 / 受阻卡 / 半折抽屉都已挂上（独立预览）");
  }

  // 玄关与书匣只通过这一只接口叫画布干活：加载、独立演示起手、按标本卡开画布、提示。
  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = { loadCanvas, openStandaloneCanvas, createSpecimenCanvas, notify };
  });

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
      decideFrontier,
      rejectBranch,
      foldNode,
      confirmStale,
      startSpotlight,
    };
  }

  const spotlight = useMemo(() => {
    if (!spotlightId) return null;
    return computeAncestorSpotlight(spotlightId, nodes, edges, meta);
  }, [spotlightId, nodes, edges, meta]);

  // 聚光灯只改视图：退暗的卡仍能点、仍能拖，盘上一个字节都不动。
  const viewNodes = useMemo(() => {
    if (!spotlight) return nodes;
    return nodes.map((node) => (spotlight.nodeIds.has(node.id) ? node : { ...node, className: "spot-dim" }));
  }, [nodes, spotlight]);

  const viewEdges = useMemo(() => {
    if (!spotlight) return edges;
    return edges.map((edge) => (
      spotlight.edgeIds.has(edge.id) ? edge : { ...edge, style: { ...edge.style, opacity: 0.25 } }
    ));
  }, [edges, spotlight]);

  const frontierCount = useMemo(
    () => nodes.filter((node) => node.data && node.data.frontierStatus === "frontier").length,
    [nodes],
  );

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
      // 折进分组里的卡由分组那一行代表，抽屉不重复列一遍。
      if (entry.foldedGroupId) continue;
      if (node.type === "frame") {
        const count = nodes.filter((other) => (nodesMeta[other.id] || {}).foldedGroupId === node.id).length;
        const label = node.data?.label || "分组";
        items.push({
          id: node.id,
          kind: "group",
          label,
          count,
          snippet: `组内 ${count} 张`,
          search: `${label} 分组 ${count}`,
        });
      } else {
        const raw = String(node.data?.text || node.data?.file || "");
        const title = titleOf(raw) || "草稿";
        const rest = raw.split("\n").slice(1).join(" ").replace(/\s+/g, " ").trim();
        items.push({
          id: node.id,
          kind: "card",
          label: title,
          count: 0,
          snippet: rest.slice(0, 30),
          search: `${title} ${raw}`,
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
          nodes={viewNodes}
          edges={viewEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onMove={onMove}
          onPaneContextMenu={onPaneContextMenu}
          onNodeContextMenu={onNodeContextMenu}
          onPaneClick={() => {
            if (spotlightId) setSpotlightId("");
          }}
          panOnDrag={tool === "pan"}
          selectionOnDrag={tool === "select"}
          zoomOnDoubleClick={false}
          minZoom={narrow ? 0.12 : 0.2}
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
        onBack={() => onNavigate("home")}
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
        onToggleTheme={onToggleTheme}
        onClose={() => setShowCloseout(true)}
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
        onFit={() => fitRef.current?.fitView({ padding: narrow ? 0.18 : 0.3, duration: 300 })}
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
        query={drawerQuery}
        onQuery={setDrawerQuery}
        onToggle={() => setShowDrawer((open) => !open)}
        onUnfold={unfold}
      />

      {frontierCount > 3 && !spotlight ? (
        <div className="frontier-hint" role="status">
          当前待拍板 {frontierCount} 张，先把分支放进左下抽屉
        </div>
      ) : null}

      {spotlight ? (
        <div className="spotlight-bar" role="status">
          <span className="spotlight-text">
            聚光模式：只保留问题锚点与 {spotlight.steps} 步上游链路 · Esc 或点空白退出
          </span>
          <span className="spotlight-acts">
            <button type="button" className="text-btn" onClick={sendSpotlightContext}>带入 AI 上下文</button>
            <button type="button" className="text-btn primary" onClick={askSpotlightAi}>直接问 AI</button>
            <button type="button" className="text-btn" onClick={() => setSpotlightId("")}>退出</button>
          </span>
        </div>
      ) : null}

      {ctxMenu ? (
        <div
          className="panel ctx-menu"
          style={{ left: Math.min(ctxMenu.x, window.innerWidth - 210), top: Math.min(ctxMenu.y, window.innerHeight - 220) }}
          onClick={(event) => event.stopPropagation()}
          role="menu"
        >
          {ctxMenu.nodeId ? (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { startSpotlight(ctxMenu.nodeId); }}
              >
                只带上游问 AI（聚光）
                <small>锚点与上游链路亮着，其余退暗</small>
              </button>
              {ctxMenu.frontier ? (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); decideFrontier(id); }}
                >
                  {ctxMenu.recommended ? "就按推荐拍板" : "选这条拍板"}
                  <small>拍板后加锁，前置已满足的下游自动升为待定</small>
                </button>
              ) : null}
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); foldNode(id); }}
              >
                {ctxMenu.kind === "frame" ? "半折收进抽屉" : "先放一边（折进抽屉）"}
                <small>只半折，不删 id，左下抽屉随时拿回</small>
              </button>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
      ) : null}

      <CloseoutModal
        open={showCloseout}
        defaultTitle={anchorQuestion.startsWith("还没有问题锚点") ? "" : anchorQuestion}
        onClose={() => setShowCloseout(false)}
        onSubmit={submitCloseout}
      />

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

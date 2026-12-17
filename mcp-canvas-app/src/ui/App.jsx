import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
} from "@xyflow/react";
import { analyzeCanvas } from "../core/detective.js";
import { buildAnchorSeed, snap8 } from "../core/layout.js";
import {
  buildKnowledgeCardMarkdown,
  createEmptyMeta,
  newId,
  planAddToStack,
  planRemoveFromStack,
  planStack,
  planUnstack,
  pruneStackMeta,
  stackTitleOf,
} from "../core/canvas-store.js";
import {
  CARD_HEIGHT_MAX,
  CARD_HEIGHT_MIN,
  applyStackMeta,
  collectStackView,
  computeAncestorSpotlight,
  estimateHeight,
  remapStackEdges,
  sideOfHandle,
  sourceHandleId,
  targetHandleId,
  titleOf,
  toCanvas,
  toFlowEdges,
  toFlowNodes,
  zoomTierOf,
} from "./canvas-model.js";
import { CanvasCtx } from "./api.js";
import { applyTheme, readTheme } from "./theme.js";
import { CardNode, ColorDots } from "./CardNode.jsx";
import { MediaNode } from "./MediaNode.jsx";
import { BlueprintNode } from "./BlueprintNode.jsx";
import { FrameNode } from "./FrameNode.jsx";
import { PillEdge } from "./PillEdge.jsx";
import { StackNode } from "./StackNode.jsx";
import { StackSheet } from "./StackSheet.jsx";
import { SheetModal } from "./SheetModal.jsx";
import { TopLeft, TopRight } from "./Chrome.jsx";
import { Dock } from "./Dock.jsx";
import { FileMenu } from "./FileMenu.jsx";
import { DetectivePop } from "./DetectivePop.jsx";
import { DraftDrawer } from "./DraftDrawer.jsx";
import { AskAiBar } from "./AskAiBar.jsx";
import { CloseoutModal } from "./CloseoutModal.jsx";
import { PERMISSION_LABEL } from "./labels.js";
import { copyOf } from "./home-copy.js";
import { addDemoFolder } from "./home-demo.js";
import { HomePage } from "./HomePage.jsx";
import { LibraryPage } from "./LibraryPage.jsx";

const NODE_TYPES = { card: CardNode, media: MediaNode, blueprint: BlueprintNode, frame: FrameNode, stack: StackNode };
const EDGE_TYPES = { pill: PillEdge };
const SAVE_DEBOUNCE_MS = 700;
/** 窄栏阈值：宿主右栏 480px 与常见窄窗统一按 560px 收窄。 */
const NARROW_MAX = 560;
const DRAFT_DRAWER_LABEL = "已折起｜暂存";
const BG_PATTERN_KEY = "cmv-bg-pattern";
const PASTE_STEP = 32;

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

/** 底纹偏好：默认微点阵，存在本机，重开画布沿上次的选择。 */
function readBgPattern() {
  try {
    return localStorage.getItem(BG_PATTERN_KEY) === "plain" ? "plain" : "dots";
  } catch {
    return "dots";
  }
}

/** 文字输入焦点判定：只有它才该吞掉画布快捷键。 */
function isTypingTarget(el) {
  if (!el) return false;
  const tag = String(el.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  return el.isContentEditable === true;
}

/** 空格另有语义：按钮 / 链接上也交给浏览器原生激活，不抢手型平移。 */
function consumesSpace(el) {
  if (isTypingTarget(el)) return true;
  const tag = String((el && el.tagName) || "").toLowerCase();
  return tag === "button" || tag === "a";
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

  const toggleTheme = useCallback((event) => {
    const next = theme === "dark" ? "light" : "dark";
    const reduced = typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof document === "undefined" || typeof document.startViewTransition !== "function") {
      applyTheme(next);
      setTheme(next);
      return;
    }
    const root = document.documentElement;
    let x = window.innerWidth - 48;
    let y = 28;
    if (event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY) && (event.clientX > 0 || event.clientY > 0)) {
      x = event.clientX;
      y = event.clientY;
    } else if (event?.currentTarget && typeof event.currentTarget.getBoundingClientRect === "function") {
      const rect = event.currentTarget.getBoundingClientRect();
      x = rect.left + rect.width / 2;
      y = rect.top + rect.height / 2;
    }
    const maxR = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.style.setProperty("--vt-x", `${x}px`);
    root.style.setProperty("--vt-y", `${y}px`);
    root.style.setProperty("--vt-r", `${Math.ceil(maxR)}px`);
    const vt = document.startViewTransition(() => {
      applyTheme(next);
      flushSync(() => {
        setTheme(next);
      });
    });
    if (vt && vt.finished && typeof vt.finished.finally === "function") {
      vt.finished.catch(() => {}).finally(() => {
        root.style.removeProperty("--vt-x");
        root.style.removeProperty("--vt-y");
        root.style.removeProperty("--vt-r");
      });
    }
  }, [theme]);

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
        serial: "01",
        serialNumber: 1,
        status: "draft",
        sealed: false,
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
          onCreateCanvas={createTopic}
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
  // 问 AI 的指针：只记 nodeId 与标题，正文由桥按 id 取，避免把整张画布塞进提示词。
  const [askFor, setAskFor] = useState(null);
  const [asking, setAsking] = useState(false);
  const [showCloseout, setShowCloseout] = useState(false);
  const [pairedCard, setPairedCard] = useState(null);
  const [narrow, setNarrow] = useState(() => (
    typeof window !== "undefined" && window.innerWidth <= NARROW_MAX
  ));
  const [ctxMenu, setCtxMenu] = useState(null);
  const [histTick, setHistTick] = useState(0);
  const [multiColorOpen, setMultiColorOpen] = useState(false);
  const [edgeEdit, setEdgeEdit] = useState(null);
  const [bgPattern, setBgPattern] = useState(readBgPattern);
  // 缩略导航图：宽屏默认展开，窄栏默认收起成右下角一枚小按钮。
  const [mapOpen, setMapOpen] = useState(() => (
    typeof window === "undefined" ? true : window.innerWidth > NARROW_MAX
  ));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  // 牌堆摊开与居中纸面都只是视野态：不换路由，也不重排背后画布。
  const [expandedStackId, setExpandedStackId] = useState("");
  const [sheetId, setSheetId] = useState("");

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
  const toolRef = useRef(tool);
  const spaceToolRef = useRef("");
  const clipboardRef = useRef([]);
  const searchInputRef = useRef(null);
  const searchQueryRef = useRef("");
  const searchIndexRef = useRef(0);

  nodesRef.current = nodes;
  edgesRef.current = edges;
  metaRef.current = meta;
  docRef.current = docInfo;
  modeRef.current = mode;
  toolRef.current = tool;
  searchQueryRef.current = searchQuery;
  searchIndexRef.current = searchIndex;

  // 宿主右侧 480px 窄栏：缩放下限与全览留白都跟着屏幕走。
  useEffect(() => {
    let wasNarrow = window.innerWidth <= NARROW_MAX;
    const onResize = () => {
      const next = window.innerWidth <= NARROW_MAX;
      setNarrow(next);
      if (next !== wasNarrow) {
        wasNarrow = next;
        // 跨过 560px 就回到该宽度的默认态：宽屏展开缩略图，窄栏收成小按钮。
        setMapOpen(!next);
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 底纹偏好写在根节点上：舞台那一层靠它决定要不要铺微点阵。
  useEffect(() => {
    document.documentElement.dataset.bg = bgPattern;
    try {
      localStorage.setItem(BG_PATTERN_KEY, bgPattern);
    } catch {
      /* 存不了只影响下次默认底纹，本轮照常切换 */
    }
  }, [bgPattern]);

  // 画布一挂上就把 --scale 与三档类名定住：首帧不该停在上一轮残留的缩放档位。
  useEffect(() => {
    syncZoomUi(1);
    // 只在挂载时同步一次首帧
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  /**
   * 缩放唯一出口：把安全夹紧后的 zoom 写进画布容器 CSS 变量 --scale，
   * 同时切三档互斥类（.zoom-mid / .zoom-far）。卡片、连线、分组框都靠这枚变量反比保清晰。
   */
  function syncZoomUi(zoom) {
    const safeZoom = Math.max(0.15, Number(zoom) || 1);
    const tier = zoomTierOf(safeZoom);
    const wrap = flowWrapRef.current;
    if (wrap) {
      wrap.style.setProperty("--scale", String(safeZoom));
      wrap.classList.toggle("zoom-mid", tier === "mid");
      wrap.classList.toggle("zoom-far", tier === "far");
    }
    const pct = Math.round(safeZoom * 100);
    if (pct !== zoomRef.current) {
      zoomRef.current = pct;
      setZoomPct(pct);
    }
    return tier;
  }

  /** 程序化取景（fitView / setViewport）之后回读真实 zoom 再同步一次。 */
  function syncZoomFromFlow() {
    const inst = fitRef.current;
    if (!inst || typeof inst.getZoom !== "function") return;
    syncZoomUi(inst.getZoom());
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
    setPairedCard(null);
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
      syncZoomFromFlow();
    }, delay);
  }

  /**
   * 单锚点起手：不居中摆一块孤岛，而是把锚点卡落到左上可读位，右边留白等卡片长出来。
   * 旧病是首帧整块 fitView 缩到 29%–42%，这里改成按锚点卡反推平移与缩放：
   * 桌面端恒为 100%，窄栏让锚点卡宽度吃掉大半屏，最小也保 78%。
   */
  function requestHome(delay = 200) {
    setTimeout(() => {
      const inst = fitRef.current;
      if (!inst) return;
      const cards = nodesRef.current.filter((node) => node.type !== "frame" && !node.hidden);
      const anchor = cards.find((node) => (metaRef.current.nodesMeta[node.id] || {}).role === "anchor") || cards[0];
      if (!anchor) {
        inst.setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 0 });
        syncZoomFromFlow();
        return;
      }
      const size = sizeOf(anchor);
      const isNarrow = window.innerWidth <= NARROW_MAX;
      const viewW = flowWrapRef.current ? flowWrapRef.current.clientWidth : window.innerWidth;
      // 窄栏：卡宽占满可视区减去两侧留白；宽卡也至少保 0.78，不缩成豆腐块。
      const readable = Math.max(0.78, Math.min(1, (viewW - 48) / Math.max(240, size.w)));
      const zoom = isNarrow ? Number(readable.toFixed(2)) : 1;
      const left = isNarrow ? 24 : 72;
      const top = isNarrow ? 116 : 84;
      inst.setViewport({
        x: Math.round(left - anchor.position.x * zoom),
        y: Math.round(top - anchor.position.y * zoom),
        zoom,
      }, { duration: 0 });
      syncZoomFromFlow();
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
    // 服务端读取画布时顺手带回配对知识卡：零额外请求就能判断首收还是修订。
    if (result && Object.prototype.hasOwnProperty.call(result, "pairedCard") && result.pairedCard !== undefined) {
      const paired = result.pairedCard;
      setPairedCard(paired && paired.cardPath
        ? {
          cardPath: paired.cardPath,
          version: paired.version || "v1.0",
          versions: Array.isArray(paired.versions) ? paired.versions : [],
        }
        : null);
    }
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
    // 牌堆成叠、拆叠、叠入会顺手刷一遍盘面：默认取景与视野复位会把人的上下文拉走，这类刷新显式跳过。
    if (options.skipFit) return;
    setExpandedStackId("");
    setSheetId("");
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
        actor: "human",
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
    // 手拉定过高度的卡不再跟正文走：只有没锁高的卡才按内容重算高度。
    const entry = (metaRef.current.nodesMeta || {})[nodeId] || {};
    const heightLocked = entry.heightLocked === true;
    // 上游一改，直接下游立刻亮角标：不等人自己想起来「上面那行字变过」。
    const downstream = edgesRef.current
      .filter((edge) => edge.source === nodeId && edge.target !== nodeId)
      .map((edge) => edge.target);
    setNodes((prev) => prev.map((node) => {
      if (node.id === nodeId) {
        const width = Number(node.width || node.style?.width) || 360;
        const next = { ...node, data: { ...node.data, text } };
        if (heightLocked) return next;
        const height = Math.max(CARD_HEIGHT_MIN, Math.min(CARD_HEIGHT_MAX, estimateHeight(text, width)));
        next.style = { ...node.style, height };
        next.height = height;
        return next;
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

  /**
   * 手拉四角四边改尺寸：宽高落到 snap8 网格，最小 240×120，
   * 并在元数据里记 heightLocked：从这一刻起改字不再强行把高度缩回去。
   */
  function resizeNode(nodeId, params) {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (!node) return;
    if (isLockedId(nodeId)) {
      notify("这张卡已锁定：先解锁再改大小");
      return;
    }
    const px = Number(params && params.x);
    const py = Number(params && params.y);
    const pw = Number(params && params.width);
    const ph = Number(params && params.height);
    const width = Math.max(240, snap8(Number.isFinite(pw) ? pw : (Number(node.width || node.style?.width) || 320)));
    const height = Math.max(120, Math.min(960, snap8(Number.isFinite(ph) ? ph : (Number(node.height || node.style?.height) || 200))));
    const x = snap8(Number.isFinite(px) ? px : node.position.x);
    const y = snap8(Number.isFinite(py) ? py : node.position.y);
    pushHistory();
    setNodes((prev) => prev.map((item) => (
      item.id === nodeId
        ? {
          ...item,
          position: { x, y },
          width,
          height,
          style: { ...item.style, width, height },
          data: { ...item.data, heightLocked: true },
        }
        : item
    )));
    setMeta((prev) => ({
      ...prev,
      nodesMeta: {
        ...prev.nodesMeta,
        [nodeId]: { ...(prev.nodesMeta[nodeId] || {}), heightLocked: true },
      },
    }));
    markDirty();
    notify(`已定尺寸 ${width}×${height}：之后改字不再自动缩高`);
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

  // —— 卡面颜色、删卡、连线走向与删除：全部走同一条守卫（锁卡不可改不可删） ——

  function isLockedId(nodeId) {
    return ((metaRef.current.nodesMeta || {})[nodeId] || {}).locked === true;
  }

  /** 写官方 JSON Canvas 的 color 字段：空串等于把颜色拿掉。 */
  function setNodeColor(nodeId, color) {
    if (isLockedId(nodeId)) {
      notify("这张卡已锁定：先解锁再改色");
      return;
    }
    const value = String(color || "");
    pushHistory();
    setNodes((prev) => prev.map((node) => (
      node.id === nodeId ? { ...node, data: { ...node.data, color: value } } : node
    )));
    markDirty();
  }

  function deleteNodes(nodeIds) {
    const ids = (nodeIds || []).filter(Boolean);
    const targets = ids.filter((id) => !isLockedId(id));
    const skipped = ids.length - targets.length;
    if (!targets.length) {
      notify(skipped ? `选中的 ${skipped} 张都已锁定：先解锁再删` : "没有可删的卡");
      return;
    }
    const targetSet = new Set(targets);
    pushHistory();
    setNodes((prev) => prev.filter((node) => !targetSet.has(node.id)));
    setEdges((prev) => prev.filter((edge) => !targetSet.has(edge.source) && !targetSet.has(edge.target)));
    setMeta((prev) => {
      const nodesMeta = { ...prev.nodesMeta };
      for (const id of targets) delete nodesMeta[id];
      const edgesMeta = { ...prev.edgesMeta };
      for (const edge of edgesRef.current) {
        if (targetSet.has(edge.source) || targetSet.has(edge.target)) delete edgesMeta[edge.id];
      }
      // 删掉的可能是一张成员卡或一整叠：牌堆死链顺手清干净，绝不留悬空的成员表。
      pruneStackMeta(nodesMeta);
      return {
        ...prev,
        nodesMeta,
        edgesMeta,
        proposals: (prev.proposals || []).filter((item) => !targetSet.has(item.targetNodeId)),
      };
    });
    markDirty();
    notify(skipped ? `已删 ${targets.length} 张，跳过 ${skipped} 张锁卡` : `已删 ${targets.length} 张卡`);
  }

  function deleteNode(nodeId) {
    deleteNodes([nodeId]);
  }

  function setColorForIds(nodeIds, color) {
    const ids = (nodeIds || []).filter(Boolean);
    const targets = ids.filter((id) => !isLockedId(id));
    const skipped = ids.length - targets.length;
    if (!targets.length) {
      notify(skipped ? `选中的 ${skipped} 张都已锁定：先解锁再改色` : "没有可改色的卡");
      return;
    }
    const targetSet = new Set(targets);
    const value = String(color || "");
    pushHistory();
    setNodes((prev) => prev.map((node) => (
      targetSet.has(node.id) ? { ...node, data: { ...node.data, color: value } } : node
    )));
    markDirty();
    notify(skipped ? `已改 ${targets.length} 张，跳过 ${skipped} 张锁卡` : `已改 ${targets.length} 张的卡面颜色`);
  }

  /** 多选对齐：左对齐看 x 最小值，顶对齐看 y 最小值，都落在 snap8 网格上。 */
  function alignSelected(axis) {
    const picked = nodesRef.current.filter((node) => node.selected && node.type !== "frame");
    const targets = picked.filter((node) => !isLockedId(node.id));
    const skipped = picked.length - targets.length;
    if (targets.length < 2) {
      notify(targets.length
        ? "至少选 2 张未锁定的卡才能对齐"
        : "选中的卡都已锁定：先解锁再对齐");
      return;
    }
    const targetSet = new Set(targets.map((node) => node.id));
    pushHistory();
    if (axis === "left") {
      const minX = Math.min(...targets.map((node) => node.position.x));
      setNodes((prev) => prev.map((node) => (
        targetSet.has(node.id) ? { ...node, position: { ...node.position, x: snap8(minX) } } : node
      )));
    } else {
      const minY = Math.min(...targets.map((node) => node.position.y));
      setNodes((prev) => prev.map((node) => (
        targetSet.has(node.id) ? { ...node, position: { ...node.position, y: snap8(minY) } } : node
      )));
    }
    markDirty();
    notify(skipped ? `已对齐 ${targets.length} 张，跳过 ${skipped} 张锁卡` : `已对齐 ${targets.length} 张卡`);
  }

  // —— 牌堆：只改元数据，成员的 .canvas 坐标、宽高与连线自始至终原样不动 ——

  /** 叠标题：优先取人手写的，其次首成员首行，都没有就落一个可读的兜底。 */
  function stackTitleFor(members, wanted) {
    const custom = stackTitleOf(wanted);
    if (custom) return custom;
    const first = members[0];
    const text = first ? String(first.data?.text || first.data?.label || first.data?.file || "") : "";
    return stackTitleOf(titleOf(text, 26)) || "未命名牌堆";
  }

  /** 目标叠当前是否锁着：叠代表或任一成员上锁，都算整叠被锁。 */
  function stackLocked(stackId) {
    const metaNow = metaRef.current.nodesMeta || {};
    const entry = metaNow[stackId] || {};
    if (entry.locked === true) return true;
    return (Array.isArray(entry.memberIds) ? entry.memberIds : []).some((id) => metaNow[id] && metaNow[id].locked === true);
  }

  /** 多选拢成一叠：本地落同一套计划，一次写盘就能看到收起态的牌堆卡。 */
  function stackSelection(rawIds, wantedTitle) {
    const ids = [...new Set((Array.isArray(rawIds) ? rawIds : []).filter(Boolean))];
    const picked = ids
      .map((id) => nodesRef.current.find((node) => node.id === id))
      .filter((node) => node && node.type !== "frame" && node.type !== "stack");
    const locked = picked.filter((node) => isLockedId(node.id));
    if (locked.length) {
      notify(`选中有 ${locked.length} 张已锁定：先解锁再拢成一叠`);
      return { ok: false, reason: "locked" };
    }
    if (picked.length < 2) {
      notify(picked.length ? "拢成一叠至少要 2 张未锁定的卡" : "先选 2 张及以上非分组的卡");
      return { ok: false, reason: "few" };
    }
    if (saveState === "conflict") {
      notify("还有一次写盘冲突没处理：先重新载入再拢叠");
      return { ok: false, reason: "conflict" };
    }
    const canvasNow = toCanvas(nodesRef.current, edgesRef.current);
    let plan;
    try {
      plan = planStack(canvasNow, metaRef.current, {
        memberIds: picked.map((node) => node.id),
        stackTitle: wantedTitle,
      });
    } catch (err) {
      notify(err && err.message ? err.message : String(err));
      return { ok: false, reason: "plan" };
    }
    pushHistory();
    const title = stackTitleFor(picked, wantedTitle);
    const ref = picked[0];
    const repSpec = plan.nodes[0] || {};
    const repW = Number(repSpec.width || ref.width || ref.style?.width) || 320;
    const repH = Number(repSpec.height || ref.height || ref.style?.height) || 200;
    const rep = {
      id: plan.stackId,
      type: "stack",
      position: {
        x: Number.isFinite(repSpec.x) ? repSpec.x : ref.position.x,
        y: Number.isFinite(repSpec.y) ? repSpec.y : ref.position.y,
      },
      style: { width: repW, height: repH },
      width: repW,
      height: repH,
      selected: false,
      data: {
        stackTitle: plan.title || title,
        memberIds: plan.memberIds,
        memberTitles: picked.map((node) => titleOf(node.data?.text || node.data?.label || node.data?.file || "")),
        collapsed: true,
        fanLayout: "grid",
        locked: false,
        color: "",
      },
    };
    const stackedSet = new Set(plan.memberIds);
    setNodes((prev) => [
      ...prev.map((item) => (stackedSet.has(item.id) ? { ...item, selected: false } : item)),
      rep,
    ]);
    setMeta((prev) => {
      const nodesMeta = { ...prev.nodesMeta };
      for (const [id, entry] of Object.entries(plan.nodesMeta)) {
        nodesMeta[id] = { ...(nodesMeta[id] || {}), ...entry };
      }
      return { ...prev, nodesMeta };
    });
    markDirty();
    notify(modeRef.current === "live"
      ? `已拢成「${plan.title || title}」：${picked.length} 张卡收成一叠，原坐标与连线都留着`
      : `独立预览：已拢成「${plan.title || title}」（只留视野态，不写盘）`);
    return { ok: true, stackId: plan.stackId };
  }

  /** 叠入一张卡：服务端按同一套计划校验并写盘，写盘后原地刷新盘面，不重置视野。 */
  async function addToStack(nodeId, stackId, options = {}) {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (!node || !nodeId || !stackId || nodeId === stackId) return { ok: false, reason: "invalid" };
    if (isLockedId(nodeId) || stackLocked(stackId)) {
      notify("这张卡或这一叠已锁定：先解锁再叠入");
      return { ok: false, reason: "locked" };
    }
    let nextMeta;
    try {
      const plan = planAddToStack(toCanvas(nodesRef.current, edgesRef.current), metaRef.current, { stackId, nodeId });
      nextMeta = plan.nodesMeta;
    } catch (err) {
      notify(err && err.message ? err.message : String(err));
      return { ok: false, reason: "plan" };
    }
    if (options.viaServer && modeRef.current === "live") {
      try {
        await saveNow();
        const result = await bridge.applyLayoutOps({
          canvasPath: docRef.current.canvasPath,
          expectedMtimeMs: docRef.current.mtimeMs,
          actor: "human",
          ops: [{ op: "addToStack", stackId, nodeId }],
        });
        if (result && result.conflict) {
          setConflictPath(result.conflictPath || "");
          setSaveState("conflict");
          return { ok: false, reason: "conflict" };
        }
        const fresh = await bridge.loadCanvas(docRef.current.canvasPath);
        applyLoad(fresh, { keepHistory: true, skipFit: true });
        return { ok: true };
      } catch (err) {
        notify(`叠入失败：${err && err.message ? err.message : err}`);
        return { ok: false, reason: "server" };
      }
    }
    pushHistory();
    // 成员留在内存节点数组里、靠 applyStackMeta 隐藏与收束连线，原地保存绝不丢坐标。
    setMeta({ ...metaRef.current, nodesMeta: nextMeta });
    markDirty();
    notify(modeRef.current === "live"
      ? "已叠入：这张卡的原坐标先记在归位参照里，移出时会回到原处"
      : "独立预览：已叠入（只留视野态，不写盘）");
    return { ok: true };
  }

  async function removeFromStack(nodeId, stackId) {
    const metaNow = metaRef.current.nodesMeta || {};
    const entry = metaNow[stackId] || {};
    if (!entry.memberIds || !entry.memberIds.includes(nodeId)) return;
    if (isLockedId(nodeId) || entry.locked === true) {
      notify("这张卡或这一叠已锁定：先解锁再移出");
      return;
    }
    let plan;
    try {
      plan = planRemoveFromStack(toCanvas(nodesRef.current, edgesRef.current), metaRef.current, { stackId, nodeId });
    } catch (err) {
      notify(err && err.message ? err.message : String(err));
      return;
    }
    pushHistory();
    const origin = metaNow[nodeId] && metaNow[nodeId].originPos;
    setNodes((prev) => prev.map((item) => (
      item.id === nodeId && origin
        ? {
          ...item,
          position: { x: origin.x, y: origin.y },
          style: { ...item.style, width: origin.width, height: origin.height },
          width: origin.width,
          height: origin.height,
        }
        : item
    )));
    setMeta({ ...metaRef.current, nodesMeta: plan.nodesMeta });
    markDirty();
    if (plan.memberIds.length < 2) setExpandedStackId("");
    notify(origin ? "已移出牌堆：回到它原来的坐标" : "已移出牌堆");
  }

  async function unstack(stackId) {
    const entry = (metaRef.current.nodesMeta || {})[stackId];
    if (!entry || entry.role !== "stack") return;
    if (stackLocked(stackId)) {
      notify("这一叠里有锁定的卡：先解锁再拆散");
      return;
    }
    let plan;
    try {
      plan = planUnstack(toCanvas(nodesRef.current, edgesRef.current), metaRef.current, { stackId });
    } catch (err) {
      notify(err && err.message ? err.message : String(err));
      return;
    }
    pushHistory();
    // 拆叠只删代表卡与成员标记：原来的坐标、宽高和连线从头到尾没动过，原地无损复原。
    setNodes((prev) => prev.filter((item) => !plan.removedNodeIds.includes(item.id)));
    setEdges((prev) => prev.filter((edge) => edge.source !== stackId && edge.target !== stackId));
    setMeta({ ...metaRef.current, nodesMeta: plan.nodesMeta });
    setExpandedStackId("");
    markDirty();
    notify(`${plan.memberIds.length} 张卡已摊回原位：原坐标与连线一条没动`);
  }

  function setStackLayout(stackId, layout) {
    const entry = (metaRef.current.nodesMeta || {})[stackId];
    if (!entry || entry.role !== "stack") return;
    const next = layout === "list" ? "list" : "grid";
    setMeta({
      ...metaRef.current,
      nodesMeta: { ...metaRef.current.nodesMeta, [stackId]: { ...entry, fanLayout: next } },
    });
    markDirty();
    notify(next === "grid" ? "摊开时按网格铺" : "摊开时按单列排");
  }

  function expandStack(stackId) {
    if (!stackId) return;
    setExpandedStackId((prev) => (prev === stackId ? "" : stackId));
  }

  function collapseStack() {
    setExpandedStackId("");
  }

  function openSheet(nodeId) {
    if (!nodeId) return;
    setSheetId(nodeId);
  }

  function closeSheet() {
    setSheetId("");
  }

  /** 居中纸面保存：正文改动走同一个 updateText，actor 由宿主凭证认成人类。 */
  function saveSheetText(nodeId, text) {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (!node) return;
    if (String(node.data?.text ?? "") === String(text)) return;
    updateText(nodeId, text);
  }

  /** 拖放叠入：松手位置落在收起态牌堆外扩 8px 的热区里才认，不相干的拖动一律放过。 */
  function handleNodeDragStop(event, node) {
    if (!node || !node.id || node.type === "stack") return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".react-flow__node-stack");
    const stackId = target ? String(target.getAttribute("data-id") || "") : "";
    if (!stackId || stackId === node.id) return;
    const entry = (metaRef.current.nodesMeta || {})[stackId];
    if (!entry || entry.role !== "stack" || entry.collapsed === false) return;
    if (isLockedId(node.id) || stackLocked(stackId)) return;
    if (entry.memberIds && entry.memberIds.includes(node.id)) return;
    addToStack(node.id, stackId);
  }


  function toggleEdgeRoute(edgeId) {
    const edge = edgesRef.current.find((item) => item.id === edgeId);
    if (!edge) return;
    const nextRoute = ((edge.data && edge.data.route) || "ortho") === "curve" ? "ortho" : "curve";
    pushHistory();
    setEdges((prev) => prev.map((item) => (
      item.id === edgeId ? { ...item, data: { ...item.data, route: nextRoute } } : item
    )));
    setMeta((prev) => ({
      ...prev,
      edgesMeta: { ...prev.edgesMeta, [edgeId]: { ...(prev.edgesMeta[edgeId] || {}), route: nextRoute } },
    }));
    markDirty();
    notify(nextRoute === "curve" ? "这条连线改走弧线" : "这条连线改走折线");
  }

  function deleteEdge(edgeId) {
    if (!edgesRef.current.some((item) => item.id === edgeId)) return;
    pushHistory();
    setEdges((prev) => prev.filter((item) => item.id !== edgeId));
    setMeta((prev) => {
      const edgesMeta = { ...prev.edgesMeta };
      delete edgesMeta[edgeId];
      return { ...prev, edgesMeta };
    });
    markDirty();
    notify("已删掉这条连线");
  }

  /** 右键菜单喊改关系标签：给目标连线发一个一次性暗号，PillEdge 就地开写。 */
  function beginEdgeLabelEdit(edgeId) {
    setEdgeEdit({ id: edgeId, nonce: Date.now() });
  }

  async function readAsset(filePath) {
    if (modeRef.current !== "live") return null;
    try {
      return await bridge.readVaultAsset(filePath);
    } catch {
      return null;
    }
  }

  /** 系统默认阅读器兜底：PDF 或代码文件在纸面窗里看不全时，交回本机程序打开。 */
  async function openVaultFile(filePath) {
    try {
      const res = await bridge.openVaultFile(filePath);
      if (res && res.filePath) {
        notify(res.opened
          ? `已用系统默认程序打开 ${res.filePath}`
          : `当前环境不自动弹窗：${res.filePath}`);
      }
      return res;
    } catch (err) {
      notify(`打开文件失败：${err && err.message ? err.message : err}`);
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
      data: { text: "", role, locked: false, proposal: null },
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
      data: { label: "新分组", folded: false },
    }]);
    setMeta((prev) => ({
      ...prev,
      nodesMeta: { ...prev.nodesMeta, [id]: { archiveTier: "open" } },
    }));
    markDirty();
    notify("分组画框已放好：把草稿卡拖进去就行");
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
      const caption = imported.filePath.split("/").pop();
      if (imported.kind === "pdf") {
        // PDF 不进正文：落成纸面文档卡，纸面预览按需再拉数据，系统阅读器兜底。
        const id = newId();
        pushHistory();
        setNodes((prev) => [...prev, {
          id,
          type: "media",
          position: { x: snap8(flowPos.x), y: snap8(flowPos.y) },
          style: { width: 360, height: 240 },
          data: {
            file: imported.filePath,
            role: "frameless-media",
            caption,
            bytes: imported.bytes,
            locked: false,
          },
        }]);
        setMeta((prev) => ({
          ...prev,
          nodesMeta: { ...prev.nodesMeta, [id]: { role: "frameless-media", archiveTier: "open" } },
        }));
        markDirty();
        notify(`已导入 PDF：${imported.filePath}`);
        return;
      }
      if (imported.kind === "image" || imported.kind === "video") {
        const id = newId();
        pushHistory();
        setNodes((prev) => [...prev, {
          id,
          type: "media",
          position: { x: snap8(flowPos.x), y: snap8(flowPos.y) },
          style: { width: 360, height: 260 },
          data: { file: imported.filePath, role: "frameless-media", caption, locked: false },
        }]);
        setMeta((prev) => ({
          ...prev,
          nodesMeta: { ...prev.nodesMeta, [id]: { role: "frameless-media", archiveTier: "open" } },
        }));
      } else {
        // 代码 / 数据 / 日志：纸面卡带文件名标题、原文件路径与一段摘录。
        const textRes = await bridge.readVaultAsset(imported.filePath);
        const full = String((textRes && textRes.text) || "");
        const excerpt = full.slice(0, 900);
        const sizeLabel = `${(Number(imported.bytes || 0) / 1024).toFixed(1)} KiB`;
        const text = [
          `### ${caption}`,
          "",
          `- 原文件：${imported.filePath}（${sizeLabel}）`,
          excerpt
            ? `- 正文摘录${full.length > excerpt.length ? "（前 900 字，全文可用系统打开读）" : ""}：`
            : "- 这个文件没有可读文本。",
          excerpt,
        ].join("\n");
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

  /** 多选批量半折：一次请求把选中的卡全收进同一个抽屉，不逐张来回刷盘。 */
  async function foldMany(nodeIds) {
    const ids = (nodeIds || []).filter((id) => !isLockedId(id));
    const skipped = (nodeIds || []).length - ids.length;
    if (!ids.length) {
      notify(skipped ? `选中的 ${skipped} 张都已锁定：先解锁再半折` : "没有可半折的卡");
      return;
    }
    const targetSet = new Set(ids);

    if (modeRef.current !== "live") {
      pushHistory();
      setNodes((prev) => prev.map((item) => (targetSet.has(item.id) ? { ...item, hidden: true } : item)));
      setMeta((prev) => {
        const nodesMeta = { ...prev.nodesMeta };
        for (const id of ids) nodesMeta[id] = { ...(nodesMeta[id] || {}), archiveTier: "half" };
        return { ...prev, nodesMeta };
      });
      setShowDrawer(true);
      notify(skipped
        ? `已半折 ${ids.length} 张，跳过 ${skipped} 张锁卡（独立预览不写盘）`
        : `已半折 ${ids.length} 张：id 一个没删（独立预览不写盘）`);
      return;
    }

    try {
      await saveNow();
      const ops = [];
      let drawerId = drawerGroupIdOf();
      if (!drawerId) {
        drawerId = newId();
        ops.push({ op: "addGroup", id: drawerId, label: DRAFT_DRAWER_LABEL, width: 520, height: 420 });
      }
      ops.push({ op: "fold", nodeIds: ids, into: drawerId });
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
        notify(skipped
          ? `已半折 ${ids.length} 张，跳过 ${skipped} 张锁卡`
          : `已半折 ${ids.length} 张：id 一个没删`);
      } else if (result && result.conflict) {
        setConflictPath(result.conflictPath || "");
        setSaveState("conflict");
      }
    } catch (err) {
      notify(`批量半折失败：${err && err.message ? err.message : err}`);
    }
  }

  function startSpotlight(nodeId) {
    setCtxMenu(null);
    setSpotlightId(nodeId);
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

  /** 打开问 AI 浮条：优先用传进来的卡，其次用当前唯一选中的卡。 */
  function openAskAi(nodeId) {
    const picked = nodeId
      || (nodesRef.current.find((node) => node.selected && node.type !== "frame") || {}).id;
    const node = picked ? nodesRef.current.find((item) => item.id === picked) : null;
    if (!node || node.type === "frame") {
      notify("先选中一张卡，再问 AI");
      return;
    }
    setAskFor({
      nodeId: node.id,
      nodeTitle: titleOf(node.data?.text || node.data?.label || node.data?.file || "") || "空白卡",
    });
  }

  /** 回答落卡：源卡右侧放一张草稿卡，正文=问题标题+回答，走同一套 nodesMeta 与写盘路径。 */
  function landAnswerCard(sourceId, question, answer, modelLabel) {
    const src = nodesRef.current.find((node) => node.id === sourceId);
    const srcWidth = Number(src?.width || src?.style?.width) || 320;
    const x = src ? snap8(src.position.x + srcWidth + 72) : 160;
    const y = src ? snap8(src.position.y) : 160;
    const heading = String(question).replace(/\s+/g, " ").trim().slice(0, 60);
    const footer = src ? `\n\n> 来自「${titleOf(src.data?.text || src.data?.label || "") || "空白卡"}」` : "";
    const id = newId();
    pushHistory();
    setNodes((prev) => [
      ...prev.map((node) => (node.selected ? { ...node, selected: false } : node)),
      {
        id,
        type: "card",
        position: { x, y },
        style: { width: 380, height: 240 },
        selected: true,
        data: { text: `### ${heading}\n\n${answer}${footer}`, role: "draft", locked: false, proposal: null },
      },
    ]);
    setMeta((prev) => ({
      ...prev,
      nodesMeta: {
        ...prev.nodesMeta,
        [id]: { role: "draft", archiveTier: "open", locked: false, origin: { kind: "ai", ref: sourceId } },
      },
    }));
    markDirty();
    setTimeout(() => {
      fitRef.current?.fitView({ nodes: [{ id: sourceId }, { id }], duration: 360, padding: 1.4, maxZoom: 1 });
      syncZoomFromFlow();
    }, 80);
    notify(`回答已落成右侧草稿卡（${modelLabel}${modeRef.current === "live" ? "，已写盘" : "，独立预览不写盘"}）`);
  }

  async function submitAskAi(question) {
    if (!askFor || asking) return;
    const text = String(question || "").trim();
    if (!text) return;
    const target = nodesRef.current.find((node) => node.id === askFor.nodeId);
    const nodeText = String(target?.data?.text || target?.data?.label || "");
    setAsking(true);
    try {
      const reply = await bridge.askAi({
        nodeId: askFor.nodeId,
        nodeTitle: askFor.nodeTitle,
        question: text,
        canvasPath: docRef.current.canvasPath,
      });
      if (!reply || !reply.answer) {
        // 真宿主里没有本地桥：退回原来的「发消息给宿主」通道，绝不假装有回答。
        const sent = await bridge.askAiAboutSelection(`${nodeText}\n\n问题：${text}`);
        notify(sent ? "已把这张卡与问题发给宿主 AI" : "当前环境没有接上 AI 通道");
        return;
      }
      landAnswerCard(askFor.nodeId, text, reply.answer, reply.model || "本地回答");
      setAskFor(null);
    } catch (err) {
      notify(`问 AI 失败：${err && err.message ? err.message : err}`);
    } finally {
      setAsking(false);
    }
  }

  async function submitCloseout(payload) {
    const canvasPath = docRef.current.canvasPath;
    if (modeRef.current === "live") {
      try {
        const result = await bridge.saveKnowledgeCard({ canvasPath, ...payload });
        if (result && result.cardPath) {
          const nextCard = {
            cardPath: result.cardPath,
            version: result.version || "v1.0",
            versions: Array.isArray(result.versions) ? result.versions : [],
          };
          setPairedCard(nextCard);
          const nextDoc = { ...docRef.current, cardVersion: nextCard.version };
          docRef.current = nextDoc;
          setDocInfo(nextDoc);
          setMeta((prev) => ({
            ...prev,
            verifiedAt: result.verifiedAt,
            knowledgeCardPath: result.cardPath,
          }));
          setShowCloseout(false);
          notify(result.archivedVersionPath
            ? `已归档 ${result.cardPath}（${nextCard.version}）；上一版已只读保留`
            : `已归档 ${result.cardPath}（${nextCard.version}）`);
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

  /** 版本回退：服务端先把当前主卡归档，再以新版本号写回目标历史版的内容。 */
  async function rollbackCloseout(targetVersion) {
    const canvasPath = docRef.current.canvasPath;
    if (modeRef.current !== "live") {
      notify("独立预览里没有历史快照：接上工作区之后才能回退");
      return;
    }
    try {
      const result = await bridge.rollbackKnowledgeCard({ canvasPath, targetVersion });
      if (result && result.cardPath) {
        const nextCard = {
          cardPath: result.cardPath,
          version: result.version || "v1.0",
          versions: Array.isArray(result.versions) ? result.versions : [],
        };
        setPairedCard(nextCard);
        const nextDoc = { ...docRef.current, cardVersion: nextCard.version };
        docRef.current = nextDoc;
        setDocInfo(nextDoc);
        setMeta((prev) => ({ ...prev, knowledgeCardPath: result.cardPath }));
        notify(`已回退到 ${targetVersion}：主卡现为 ${nextCard.version}，历史快照都保留`);
      }
    } catch (err) {
      notify(`回退失败：${err && err.message ? err.message : err}`);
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
        pairedCard: Object.prototype.hasOwnProperty.call(sc, "pairedCard") ? sc.pairedCard : undefined,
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

  /** 拖已有连线的端点换绑到另一张卡：id 与关系标签原样保留，只改两端。 */
  function onReconnect(oldEdge, connection) {
    if (!oldEdge || !connection || !connection.source || !connection.target) return;
    pushHistory();
    setEdges((prev) => prev.map((edge) => (
      edge.id === oldEdge.id
        ? {
          ...edge,
          source: connection.source,
          target: connection.target,
          sourceHandle: connection.sourceHandle || edge.sourceHandle,
          targetHandle: connection.targetHandle || edge.targetHandle,
        }
        : edge
    )));
    markDirty();
    notify("已把这条连线换接到新的一端");
  }

  // —— 站内剪贴板：复制、再制、粘贴与剪贴板图片入 assets/ ——

  function copySelection() {
    const picked = nodesRef.current.filter((node) => node.selected && node.type !== "frame");
    if (!picked.length) {
      notify("先选中卡片，再按 Ctrl+C");
      return false;
    }
    const metaMap = metaRef.current.nodesMeta || {};
    clipboardRef.current = picked.map((node) => ({
      type: node.type,
      x: node.position.x,
      y: node.position.y,
      width: Number(node.width || node.style?.width) || 320,
      height: Number(node.height || node.style?.height) || 200,
      data: clone(node.data || {}),
      meta: {
        role: (metaMap[node.id] || {}).role,
        color: node.data?.color || "",
        heightLocked: (metaMap[node.id] || {}).heightLocked === true,
      },
    }));
    notify(`已复制 ${picked.length} 张卡`);
    return true;
  }

  /** 错峰落点：从起点按 32px 斜向找空位，避开已有卡与本轮刚贴出的卡。 */
  function freeSlotFor(startX, startY, width, height, placed) {
    let x = snap8(startX);
    let y = snap8(startY);
    const busy = (px, py) => {
      const overlaps = (node) => (
        Math.abs(node.position.x - px) < width + 16
        && Math.abs(node.position.y - py) < height + 16
      );
      if (nodesRef.current.some((node) => node.type !== "frame" && overlaps(node))) return true;
      return placed.some((rect) => Math.abs(rect.x - px) < width + 16 && Math.abs(rect.y - py) < height + 16);
    };
    for (let tries = 0; tries < 40; tries += 1) {
      if (!busy(x, y)) break;
      x = snap8(x + PASTE_STEP);
      y = snap8(y + PASTE_STEP);
    }
    return { x, y };
  }

  function pasteFromClipboard(dx = PASTE_STEP, dy = PASTE_STEP) {
    const items = clipboardRef.current;
    if (!items.length) {
      notify("站内剪贴板还空着：先选中卡片按 Ctrl+C");
      return false;
    }
    pushHistory();
    const placed = [];
    const created = items.map((item) => {
      const slot = freeSlotFor(item.x + dx, item.y + dy, item.width, item.height, placed);
      placed.push({ x: slot.x, y: slot.y });
      const role = item.meta.role || "card";
      const data = {
        ...item.data,
        role,
        locked: false,
        proposal: null,
        stale: false,
        heightLocked: item.meta.heightLocked === true,
        color: item.meta.color || item.data.color || "",
      };
      return {
        id: newId(),
        type: item.type,
        position: slot,
        style: { width: item.width, height: item.height },
        data,
        role,
        heightLocked: data.heightLocked,
      };
    });
    setNodes((prev) => [...prev, ...created.map((item) => ({
      id: item.id,
      type: item.type,
      position: item.position,
      style: item.style,
      data: item.data,
    }))]);
    setMeta((prev) => {
      const nodesMeta = { ...prev.nodesMeta };
      for (const item of created) {
        nodesMeta[item.id] = { role: item.role, archiveTier: "open", heightLocked: item.heightLocked };
      }
      return { ...prev, nodesMeta };
    });
    markDirty();
    notify(`已粘贴 ${created.length} 张卡：错峰 ${PASTE_STEP}px 并避开已有卡片`);
    return true;
  }

  function duplicateSelection() {
    const picked = nodesRef.current.filter((node) => node.selected && node.type !== "frame");
    if (picked.length) {
      copySelection();
      pasteFromClipboard(PASTE_STEP, PASTE_STEP);
      return;
    }
    pasteFromClipboard(PASTE_STEP, PASTE_STEP);
  }

  /** 系统剪贴板里的图片：有就直接落进 assets/ 成一张无框图卡。 */
  async function readClipboardImageFiles() {
    if (typeof navigator === "undefined" || !navigator.clipboard || typeof navigator.clipboard.read !== "function") {
      return [];
    }
    try {
      const items = await navigator.clipboard.read();
      const files = [];
      for (const item of items) {
        const type = (item.types || []).find((mime) => String(mime).startsWith("image/"));
        if (!type) continue;
        const blob = await item.getType(type);
        const ext = String(type).split("/")[1].split("+")[0] || "png";
        const name = `剪贴板截图-${Date.now()}-${files.length + 1}.${ext === "jpeg" ? "jpg" : ext}`;
        files.push(new File([blob], name, { type }));
      }
      return files;
    } catch {
      return [];
    }
  }

  async function pasteBoard() {
    const center = projectRef.current
      ? projectRef.current.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
      : { x: 160, y: 160 };
    const files = await readClipboardImageFiles();
    if (files.length) {
      if (modeRef.current !== "live") {
        notify("独立预览：剪贴板图片要接上宿主才能落进 assets/");
        return;
      }
      for (let i = 0; i < files.length; i += 1) {
        await importDropped(files[i], { x: center.x + i * PASTE_STEP, y: center.y + i * PASTE_STEP });
      }
      return;
    }
    pasteFromClipboard();
  }

  // —— 画布内检索：Ctrl/Cmd+F 打开顶部紧凑搜索条 ——

  function searchMatchesOf(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    return nodesRef.current
      .filter((node) => {
        const hay = `${node.data?.text || ""} ${node.data?.label || ""} ${node.data?.file || ""}`;
        return hay.toLowerCase().includes(q);
      })
      .map((node) => node.id);
  }

  function focusSearchHit(nodeId) {
    const node = nodesRef.current.find((item) => item.id === nodeId);
    if (!node) return;
    const size = sizeOf(node);
    const inst = fitRef.current;
    const current = inst && typeof inst.getZoom === "function" ? inst.getZoom() : 1;
    // 命中卡一律拉到可读比例再居中：远景下跳过去也看得清字。
    const zoom = Math.max(0.85, Math.min(1.2, current || 1));
    setNodes((prev) => prev.map((item) => ({ ...item, selected: item.id === nodeId })));
    if (inst) {
      inst.setCenter(node.position.x + size.w / 2, node.position.y + size.h / 2, { zoom, duration: 320 });
    }
  }

  function stepSearch(delta) {
    const hits = searchMatchesOf(searchQueryRef.current);
    if (!hits.length) return;
    // 用 ref 取当前游标：全局键盘监听只闭包一次，不能读初次渲染的 state。
    const next = (searchIndexRef.current + delta + hits.length) % hits.length;
    searchIndexRef.current = next;
    setSearchIndex(next);
    focusSearchHit(hits[next]);
  }

  function openSearch() {
    setSearchOpen(true);
    searchIndexRef.current = 0;
    setSearchIndex(0);
    setTimeout(() => {
      const input = searchInputRef.current;
      if (input) {
        input.focus();
        input.select();
      }
    }, 40);
  }

  function onMove(_, viewport) {
    syncZoomUi(viewport && viewport.zoom);
  }

  function onPaneContextMenu(event) {
    event.preventDefault();
    const pos = projectRef.current
      ? projectRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      : { x: 120, y: 120 };
    setCtxMenu({ mode: "pane", x: event.clientX, y: event.clientY, flow: pos });
  }

  function onNodeContextMenu(event, node) {
    event.preventDefault();
    const picked = nodesRef.current.filter((item) => item.selected && item.type !== "frame");
    const multi = node.selected && picked.length >= 2;
    setCtxMenu({
      mode: multi ? "multi" : "card",
      x: event.clientX,
      y: event.clientY,
      nodeId: node.id,
      kind: node.type,
      frontier: node.data && node.data.frontierStatus === "frontier",
      locked: Boolean(node.data && node.data.locked),
      count: picked.length,
    });
  }

  function onEdgeContextMenu(event, edge) {
    event.preventDefault();
    setCtxMenu({
      mode: "edge",
      x: event.clientX,
      y: event.clientY,
      edgeId: edge.id,
      edgeRoute: (edge.data && edge.data.route) || "ortho",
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
          // ?canvas= 只给独立桥预览指定画布用：带不上就退回默认画布。
          const wanted = new URLSearchParams(location.search).get("canvas") || undefined;
          const result = await bridge.loadCanvas(wanted);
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
      const typing = isTypingTarget(event.target);
      const meta = event.metaKey || event.ctrlKey;
      const key = String(event.key || "").toLowerCase();

      // 空格是临时手型：按住拖画布，松开立刻回原来的工具。
      if (event.code === "Space" && !event.repeat) {
        if (consumesSpace(event.target) || spaceToolRef.current) return;
        event.preventDefault();
        spaceToolRef.current = toolRef.current;
        setTool("pan");
        return;
      }

      if (!meta) return;
      if (key === "z" && !event.shiftKey) {
        if (typing) return;
        event.preventDefault();
        undo();
        return;
      }
      if ((key === "z" && event.shiftKey) || key === "y") {
        if (typing) return;
        event.preventDefault();
        redo();
        return;
      }
      if (key === "c" && !typing) {
        // 有真实文本选区时让浏览器照常复制，不抢。
        const picked = typeof window.getSelection === "function" ? String(window.getSelection()) : "";
        if (picked) return;
        event.preventDefault();
        copySelection();
        return;
      }
      if (key === "d" && !typing) {
        event.preventDefault();
        duplicateSelection();
        return;
      }
      if (key === "v" && !typing) {
        event.preventDefault();
        pasteBoard();
        return;
      }
      if (key === "f" && !typing) {
        event.preventDefault();
        openSearch();
      }
    };
    const onKeyUp = (event) => {
      if (event.code !== "Space" || !spaceToolRef.current) return;
      setTool(spaceToolRef.current);
      spaceToolRef.current = "";
    };
    const onBlur = () => {
      if (!spaceToolRef.current) return;
      setTool(spaceToolRef.current);
      spaceToolRef.current = "";
    };
    const onEsc = (event) => {
      if (event.key !== "Escape") return;
      if (isTypingTarget(event.target)) return;
      setSearchOpen((open) => (open ? false : open));
      setSpotlightId((current) => (current ? "" : current));
      // 摊开的一叠先收拢：Esc 只退一层视野，不连画布一起复位。
      setExpandedStackId("");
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
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onEsc);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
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
        { id: groupId, type: "group", x: 80, y: 300, width: 440, height: 56, label: "已折起｜暂存" },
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
        cost: "附录与配图全部推到明天上午",
        archiveTier: "open",
      },
      [altId]: {
        role: "decision",
        frontierStatus: "frontier",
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
  if (!api.current) api.current = {};
  // 每次渲染换上新回调：节点组件里点开的「摊开」「纸面」「移出牌堆」永远拿到最新盘面。
  Object.assign(api.current, {
    notify,
    updateText,
    resizeNode,
    toggleLock,
    updateEdgeLabel,
    resolveProposal,
    readAsset,
    openVaultFile,
    setPermission,
    focusNodes,
    selectNode,
    decideFrontier,
    rejectBranch,
    foldNode,
    confirmStale,
    startSpotlight,
    setNodeColor,
    deleteNode,
    toggleEdgeRoute,
    deleteEdge,
    expandStack,
    collapseStack,
    setStackLayout,
    openSheet,
    closeSheet,
    addToStack,
    removeFromStack,
    unstack,
    stackSelection,
    saveSheetText,
  });

  const spotlight = useMemo(() => {
    if (!spotlightId) return null;
    return computeAncestorSpotlight(spotlightId, nodes, edges, meta);
  }, [spotlightId, nodes, edges, meta]);

  // 多选批量条只管非分组卡：选满 2 张就收起单卡浮条，换成顶部那条。
  const selectedCards = useMemo(
    () => nodes.filter((node) => node.selected && node.type !== "frame"),
    [nodes],
  );
  const singleSelected = selectedCards.length <= 1;

  // 摊开一叠时整盘退淡：只留空间上下文，不切页面；叠内的成员卡交给浮纸面逐张读。
  const stackView = useMemo(
    () => (expandedStackId ? collectStackView(meta) : null),
    [expandedStackId, meta],
  );
  const stackMemberSet = useMemo(() => {
    if (!stackView) return new Set();
    const entry = (meta.nodesMeta || {})[expandedStackId] || {};
    const members = new Set(Array.isArray(entry.memberIds) ? entry.memberIds : []);
    members.add(expandedStackId);
    return members;
  }, [stackView, meta, expandedStackId]);

  // 聚光灯与牌堆只改视图层：成员与原连线保留在底表，渲染态按叠收放实时映射。
  const viewNodes = useMemo(() => {
    const nodesMeta = meta.nodesMeta || {};
    const titleById = new Map(nodes.map((node) => [
      node.id,
      titleOf(node.data?.text || node.data?.label || node.data?.file || ""),
    ]));
    const mapped = nodes.map((node) => {
      let data = { ...node.data, singleSelected };
      if (node.type === "stack") {
        const entry = nodesMeta[node.id] || {};
        const memberIds = Array.isArray(entry.memberIds) ? entry.memberIds : (node.data?.memberIds || []);
        data = {
          ...data,
          stackTitle: entry.stackTitle || node.data?.stackTitle || "未命名牌堆",
          memberIds,
          memberTitles: memberIds.map((id) => titleById.get(id)).filter(Boolean),
          collapsed: entry.collapsed !== false,
          fanLayout: entry.fanLayout === "list" ? "list" : "grid",
        };
      }
      const next = { ...node, data };
      if (!spotlight || spotlight.nodeIds.has(node.id)) return next;
      return { ...next, className: "spot-dim" };
    });
    return applyStackMeta(mapped, meta);
  }, [nodes, meta, spotlight, singleSelected]);

  const flowNodes = useMemo(() => {
    if (!stackMemberSet.size) return viewNodes;
    return viewNodes.filter((node) => !stackMemberSet.has(node.id));
  }, [viewNodes, stackMemberSet]);

  const viewEdges = useMemo(() => {
    const nonce = edgeEdit ? edgeEdit.nonce : 0;
    const mapped = edges.map((edge) => {
      const withNonce = edgeEdit && edgeEdit.id === edge.id
        ? { ...edge, data: { ...edge.data, editNonce: nonce } }
        : edge;
      if (!spotlight) return withNonce;
      return spotlight.edgeIds.has(edge.id)
        ? withNonce
        : { ...withNonce, style: { ...withNonce.style, opacity: 0.25 } };
    });
    return remapStackEdges(mapped, meta);
  }, [edges, meta, spotlight, edgeEdit]);

  const flowEdges = useMemo(() => {
    if (!stackMemberSet.size) return viewEdges;
    return viewEdges.filter((edge) => !stackMemberSet.has(edge.source) && !stackMemberSet.has(edge.target));
  }, [viewEdges, stackMemberSet]);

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
  // 检索命中按当前节点现算：标题、正文、文件名都能搜到。
  const searchMatches = searchMatchesOf(searchQuery);

  return (
    <CanvasCtx.Provider value={api.current}>
      <div className="stage" aria-hidden="true" />
      <div className="stage-grain" aria-hidden="true" />

      <div
        className={`flow-wrap${expandedStackId ? " has-expanded-stack" : ""}`}
        ref={flowWrapRef}
        onDoubleClick={onFlowDoubleClick}
      >
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onReconnect={onReconnect}
          edgesReconnectable
          onNodeDragStop={handleNodeDragStop}
          onMove={onMove}
          onInit={() => {
            // 初始化与 resize 走同一个 560px 阈值，避免首帧判定和后续拖窗不一致。
            setNarrow(window.innerWidth <= NARROW_MAX);
            syncZoomFromFlow();
          }}
          onPaneContextMenu={onPaneContextMenu}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu}
          onPaneClick={() => {
            if (spotlightId) setSpotlightId("");
          }}
          panOnDrag={tool === "pan"}
          selectionOnDrag={tool === "select"}
          zoomOnDoubleClick={false}
          minZoom={narrow ? 0.12 : 0.2}
          maxZoom={2}
          fitView={false}
          onlyRenderVisibleElements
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

          {mapOpen ? (
            <div className="minimap-dock" data-narrow={narrow ? "true" : undefined}>
              <MiniMap
                className="canvas-minimap"
                style={{ width: 180, height: 120 }}
                pannable
                zoomable
                maskColor={theme === "dark" ? "rgba(20, 19, 18, 0.62)" : "rgba(239, 236, 228, 0.72)"}
                maskStrokeColor="#E8540F"
                maskStrokeWidth={1.2}
                nodeColor={(node) => (
                  node.type === "frame"
                    ? "rgba(120, 112, 98, 0.18)"
                    : node.selected
                      ? "#E8540F"
                      : "rgba(120, 112, 98, 0.55)"
                )}
                nodeStrokeWidth={0}
                ariaLabel="画布缩略导航图"
              />
              <button
                type="button"
                className="minimap-close"
                title="收起缩略导航图"
                aria-label="收起缩略导航图"
                onClick={() => setMapOpen(false)}
              >
                ×
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="minimap-toggle"
              title="展开缩略导航图"
              aria-label="展开缩略导航图"
              onClick={() => setMapOpen(true)}
            >
              <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true">
                <path d="M2.4 4.2 6.2 2.8l3.6 1.4 3.8-1.4v9l-3.8 1.4-3.6-1.4-3.8 1.4z" />
                <path d="M6.2 2.8v9M9.8 4.2v9" />
              </svg>
            </button>
          )}
        </ReactFlow>
      </div>

      {expandedStackId ? (
        <StackSheet
          stackId={expandedStackId}
          meta={meta}
          nodes={nodes}
          narrow={narrow}
        />
      ) : null}

      {sheetId ? (
        <SheetModal
          node={nodes.find((item) => item.id === sheetId) || null}
          meta={meta}
          pairedCard={pairedCard}
          theme={theme}
          onSaveText={saveSheetText}
          onResolveProposal={resolveProposal}
          onRollback={rollbackCloseout}
          onOpenVaultFile={openVaultFile}
          onReadAsset={readAsset}
          onClose={() => setSheetId("")}
        />
      ) : null}

      {searchOpen ? (
        <div className="panel canvas-search-bar" role="search" aria-label="画布内检索">
          <div className="canvas-search-row">
            <input
              ref={searchInputRef}
              className="canvas-search-input"
              value={searchQuery}
              placeholder="找卡片标题、正文或文件名"
              aria-label="画布内检索关键词"
              spellCheck={false}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                searchIndexRef.current = 0;
                setSearchIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  stepSearch(event.shiftKey ? -1 : 1);
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  setSearchOpen(false);
                }
              }}
            />
            <span className="canvas-search-count" aria-hidden="true">
              {searchMatches.length ? `${Math.min(searchIndex + 1, searchMatches.length)} / ${searchMatches.length}` : "0 / 0"}
            </span>
            <button type="button" className="canvas-search-step" title="上一条（Shift+回车）" aria-label="上一条" onClick={() => stepSearch(-1)}>↑</button>
            <button type="button" className="canvas-search-step" title="下一条（回车）" aria-label="下一条" onClick={() => stepSearch(1)}>↓</button>
            <button type="button" className="canvas-search-step" title="关闭（Esc）" aria-label="关闭检索" onClick={() => setSearchOpen(false)}>×</button>
          </div>
          {searchQuery.trim() ? (
            searchMatches.length ? (
              <ul className="canvas-search-hits">
                {searchMatches.slice(0, 5).map((id) => {
                  const hit = nodes.find((item) => item.id === id);
                  const label = titleOf(hit?.data?.text || hit?.data?.label || hit?.data?.file || "") || "空白卡";
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        className="canvas-search-hit"
                        onClick={() => {
                          const index = searchMatches.findIndex((item) => item === id);
                          const next = index < 0 ? 0 : index;
                          searchIndexRef.current = next;
                          setSearchIndex(next);
                          focusSearchHit(id);
                        }}
                      >
                        {label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="canvas-search-note">没有命中：换个词，或先点空白退出检索。</p>
            )
          ) : null}
        </div>
      ) : null}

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
        onAskAi={() => openAskAi()}
      />

      {askFor ? (
        <AskAiBar
          key={askFor.nodeId}
          nodeTitle={askFor.nodeTitle}
          busy={asking}
          onAsk={submitAskAi}
          onClose={() => setAskFor(null)}
        />
      ) : null}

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

      {selectedCards.length >= 2 ? (
        <div
          className="panel multi-toolbar nodrag nopan"
          role="toolbar"
          aria-label="多选批量动作"
          onClick={(event) => event.stopPropagation()}
        >
          <span className="multi-count">已选 {selectedCards.length} 张</span>
          <button
            type="button"
            className="tool-btn"
            title="把这批卡收成一叠：只记元数据，原坐标与连线一条不动"
            onClick={() => {
              const out = stackSelection(selectedCards.map((node) => node.id));
              if (out.ok) setExpandedStackId("");
            }}
          >
            拢成一叠
          </button>
          <button
            type="button"
            className="tool-btn"
            aria-expanded={multiColorOpen}
            title="给选中的卡统一换一层极淡的纸色（跳过锁卡）"
            onClick={() => setMultiColorOpen((open) => !open)}
          >
            批量改色
          </button>
          <button
            type="button"
            className="tool-btn"
            title="一次把选中的卡半折收进左下抽屉：只收不删"
            onClick={() => foldMany(selectedCards.map((node) => node.id))}
          >
            批量折进抽屉
          </button>
          <button
            type="button"
            className="tool-btn"
            title="按最左那张的 x 对齐（跳过锁卡）"
            onClick={() => alignSelected("left")}
          >
            左对齐
          </button>
          <button
            type="button"
            className="tool-btn"
            title="按最上面那张的 y 对齐（跳过锁卡）"
            onClick={() => alignSelected("top")}
          >
            顶对齐
          </button>
          <button
            type="button"
            className="tool-btn danger"
            title="删掉选中的卡（跳过锁卡）"
            onClick={() => deleteNodes(selectedCards.map((node) => node.id))}
          >
            批量删卡
          </button>
          {multiColorOpen ? (
            <ColorDots
              current="none"
              onPick={(value) => {
                setMultiColorOpen(false);
                setColorForIds(selectedCards.map((node) => node.id), value);
              }}
            />
          ) : null}
        </div>
      ) : null}

      {ctxMenu ? (
        <div
          className="panel ctx-menu"
          style={{ left: Math.min(ctxMenu.x, window.innerWidth - 210), top: Math.min(ctxMenu.y, window.innerHeight - 220) }}
          onClick={(event) => event.stopPropagation()}
          role="menu"
        >
          {ctxMenu.mode === "multi" ? (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { setCtxMenu(null); stackSelection(selectedCards.map((node) => node.id)); }}
              >
                拢成一叠
                <small>只记元数据：成员原坐标、宽高与连线一条不动</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { setCtxMenu(null); foldMany(selectedCards.map((node) => node.id)); }}
              >
                批量折进抽屉
                <small>只半折，不删 id，左下抽屉随时拿回</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { setCtxMenu(null); alignSelected("left"); }}
              >
                左对齐
                <small>按最左那张的 x 对齐，跳过锁卡</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { setCtxMenu(null); alignSelected("top"); }}
              >
                顶对齐
                <small>按最上面那张的 y 对齐，跳过锁卡</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { setCtxMenu(null); deleteNodes(selectedCards.map((node) => node.id)); }}
              >
                批量删卡
                <small>锁卡跳过，跳过几张会当面说清</small>
              </button>
            </>
          ) : null}

          {ctxMenu.mode === "card" ? (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); openAskAi(id); }}
              >
                问 AI 这张卡
                <small>只发 id、标题与你的问题，回答落成右侧草稿卡</small>
              </button>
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
                  拍板这条
                  <small>拍板后加锁，前置已满足的下游自动升为待定</small>
                </button>
              ) : null}
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); toggleLock(id); }}
              >
                {ctxMenu.locked ? "解锁" : "锁定"}
                <small>{ctxMenu.locked ? "解锁后 AI 才可以提案改它" : "锁定后 AI 物理改不了这张卡"}</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); foldNode(id); }}
              >
                {ctxMenu.kind === "frame" ? "半折收进抽屉" : "先放一边（折进抽屉）"}
                <small>只半折，不删 id，左下抽屉随时拿回</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); openSheet(id); }}
              >
                展开纸面
                <small>居中大纸面读与改；Esc 或点纸面外合上，视野不动</small>
              </button>
              {ctxMenu.kind === "stack" ? (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); unstack(id); }}
                >
                  拆散这叠
                  <small>删掉代表卡；成员原坐标、宽高与连线原样复原</small>
                </button>
              ) : null}
              <button
                type="button"
                className="ctx-item"
                disabled={ctxMenu.locked}
                title={ctxMenu.locked ? "已锁定，先解锁再删" : undefined}
                onClick={() => { const id = ctxMenu.nodeId; setCtxMenu(null); deleteNode(id); }}
              >
                删卡
                <small>{ctxMenu.locked ? "已锁定，先解锁再删" : "连带它身上的连线一起删掉"}</small>
              </button>
            </>
          ) : null}

          {ctxMenu.mode === "edge" ? (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.edgeId; setCtxMenu(null); beginEdgeLabelEdit(id); }}
              >
                改关系标签
                <small>就地开写，回车落定，Esc 放弃</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.edgeId; setCtxMenu(null); toggleEdgeRoute(id); }}
              >
                {ctxMenu.edgeRoute === "curve" ? "切回折线" : "切成弧线"}
                <small>走向写在 meta.edgesMeta 的 route 字段</small>
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => { const id = ctxMenu.edgeId; setCtxMenu(null); deleteEdge(id); }}
              >
                删连线
                <small>两端卡片一个字都不动</small>
              </button>
            </>
          ) : null}

          {ctxMenu.mode === "pane" ? (
            <>
              <button type="button" className="ctx-item" onClick={() => { addCard(ctxMenu.flow); setCtxMenu(null); }}>
                新建卡
              </button>
              <button type="button" className="ctx-item" onClick={() => { addGroup(ctxMenu.flow); setCtxMenu(null); }}>
                新建分组
              </button>
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  setBgPattern((current) => (current === "dots" ? "plain" : "dots"));
                  setCtxMenu(null);
                }}
              >
                切换底纹：{bgPattern === "dots" ? "纯暖纸" : "微点阵"}
                <small>当前是{bgPattern === "dots" ? "微点阵" : "纯暖纸"}，只换底，不动任何卡片</small>
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <CloseoutModal
        open={showCloseout}
        defaultTitle={anchorQuestion.startsWith("还没有问题锚点") ? "" : anchorQuestion}
        isRevision={Boolean(pairedCard && pairedCard.cardPath)}
        currentVersion={(pairedCard && pairedCard.version) || "v1.0"}
        versions={pairedCard && Array.isArray(pairedCard.versions) ? pairedCard.versions : []}
        onRollback={rollbackCloseout}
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

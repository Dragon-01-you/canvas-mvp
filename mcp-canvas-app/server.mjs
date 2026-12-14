#!/usr/bin/env node
/**
 * 本地 MCP 服务（stdio）：画布唯一写者。
 * 标准轨：xxx.canvas 只写 JSON Canvas 1.0 官方键。
 * 扩展轨：xxx.canvas.meta.json 存无框形态、线路类型、笔迹。
 * 注意：本文件任何运行路径都不得写 stdout（会污染协议），诊断一律走 console.error。
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  cleanStandardCanvas,
  reconcileMeta,
  createEmptyMeta,
  makeSummary,
  upsertNode,
  upsertEdge,
  removeNodes,
  removeEdges,
  getNode,
  newId,
  createTextNode,
  createGroupNode,
  createEdge,
  nodesInGroup,
  buildKnowledgeCardMarkdown,
  SIDES,
  PERMISSION_MODES,
  FRONTIER_STATUSES,
  ARCHIVE_TIERS,
  EDGE_SEMANTICS,
  EDGE_STRENGTHS,
  ROLES,
} from "./src/core/canvas-store.js";
import {
  buildSixZoneTemplate,
  buildAnchorSeed,
  placeRelativeSlot,
  autoSides,
  snap8,
} from "./src/core/layout.js";
import { analyzeCanvas, formatGrowthLogEntry } from "./src/core/detective.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_HTML_PATH = path.join(HERE, "dist", "app.html");
const APP_URI = "ui://canvas-mvp/app.html";
const DEFAULT_CANVAS = "01-实战测试画布.canvas";
const IMAGE_LIMIT = 4 * 1024 * 1024;
const VIDEO_LIMIT = 15 * 1024 * 1024;
const IMPORT_TEXT_LIMIT = 1 * 1024 * 1024;
const TEXT_LIMIT = 100000;
const INLINE_DATA_LIMIT = 700000;
const ASSET_DIR = "assets";

/** 服务端硬预算：提示词只是建议，这里是真正拦得住的那道闸。 */
const HARD_BUDGET = Object.freeze({ maxCards: 5, maxConclusions: 2, maxCharsPerCard: 120 });

/** 折起抽屉收成的高度。 */
const FOLDED_DRAWER_HEIGHT = 56;

/** 连线语义对应的官方标签（写在 JSON Canvas 官方 label 键里，不写进节点正文）。 */
const SEMANTIC_LABELS = Object.freeze({
  cause: "因为",
  derive: "所以",
  support: "支持",
  contradict: "反例",
  pending: "待定",
  source: "来源",
});

/** 每种语义默认的线型，避免出现「实线表示待定」这种自相矛盾的画法。 */
const SEMANTIC_STRENGTH = Object.freeze({
  cause: "solid",
  derive: "solid",
  support: "solid",
  contradict: "dotted",
  pending: "dashed",
  source: "dotted",
});

const IMAGE_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};
const TEXT_MIME = { ".md": "text/markdown", ".txt": "text/plain" };
const VIDEO_MIME = { ".mp4": "video/mp4", ".webm": "video/webm" };

function parseArgs(argv) {
  const out = { root: "", log: "" };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && argv[i + 1]) out.root = argv[(i += 1)];
    else if (arg.startsWith("--root=")) out.root = arg.slice(7);
    else if (arg === "--log" && argv[i + 1]) out.log = argv[(i += 1)];
    else if (arg.startsWith("--log=")) out.log = arg.slice(6);
  }
  return out;
}

const argv = parseArgs(process.argv);
const VAULT_ROOT = path.resolve(HERE, argv.root || path.join("..", "test-vault"));
const LOG_PATH = path.resolve(HERE, argv.log || path.join("..", ".scratch", "detective", "watch-log.jsonl"));

// —— 路径与文件 ——

function resolveCanvasPath(input) {
  const raw = typeof input === "string" && input.trim() ? input.trim() : DEFAULT_CANVAS;
  const target = path.resolve(VAULT_ROOT, raw);
  const rel = path.relative(VAULT_ROOT, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`画布路径越出工作区根目录：${raw}`);
  }
  return target;
}

function resolveVaultFile(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("必须给出工作区内的文件路径");
  const target = path.resolve(VAULT_ROOT, input);
  const rel = path.relative(VAULT_ROOT, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`文件路径越出工作区根目录：${input}`);
  }
  return target;
}

function relOf(target) {
  return path.relative(VAULT_ROOT, target).split(path.sep).join("/");
}

/** 按扩展名判资源类别：image / text / video，其余返回空串。 */
function kindOfExt(ext) {
  if (IMAGE_MIME[ext]) return "image";
  if (TEXT_MIME[ext]) return "text";
  if (VIDEO_MIME[ext]) return "video";
  return "";
}

function mimeOf(ext) {
  return IMAGE_MIME[ext] || TEXT_MIME[ext] || VIDEO_MIME[ext] || "application/octet-stream";
}

function mbLabel(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(0)} MiB`;
}

/**
 * 清洗外部文件名：只留安全字符与中文，去掉任何目录成分，挡住 ../ 穿越。
 * 返回形如 "笔记-2026.md" 的纯文件名，扩展名由调用方单独传回。
 */
function sanitizeAssetName(input, ext) {
  const base = path.basename(String(input || "").replace(/\\/g, "/"));
  const stemRaw = base.slice(0, base.length - path.extname(base).length);
  let stem = stemRaw
    .normalize("NFKC")
    .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!stem) stem = "asset";
  if (stem.length > 60) stem = stem.slice(0, 60);
  return `${stem}${ext}`;
}

async function statSafe(target) {
  try {
    return await fs.stat(target);
  } catch {
    return null;
  }
}

async function writeFileAtomic(target, content) {
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(tmp, content, "utf8");
  try {
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.writeFile(target, content, "utf8");
    await fs.rm(tmp, { force: true }).catch(() => {});
    console.error(`[canvas-mvp] 原子替换失败，已直接写入：${err && err.message}`);
  }
}

async function readMeta(canvas, target) {
  const metaPath = `${target}.meta.json`;
  try {
    const text = await fs.readFile(metaPath, "utf8");
    return reconcileMeta(canvas, JSON.parse(text));
  } catch {
    return createEmptyMeta();
  }
}

async function readCanvas(target) {
  const stat = await statSafe(target);
  if (!stat) {
    return { canvas: { nodes: [], edges: [] }, meta: createEmptyMeta(), mtimeMs: 0, exists: false };
  }
  const text = await fs.readFile(target, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("画布文件不是合法 JSON，请先在原生 Obsidian 里确认");
  }
  const canvas = cleanStandardCanvas(parsed);
  const meta = await readMeta(canvas, target);
  return { canvas, meta, mtimeMs: stat.mtimeMs, exists: true };
}

/** 成长日志：与 .canvas 同目录同名的第三个文件（<name>.log.md）。 */
function logMdPathOf(target) {
  return `${target.replace(/\.canvas$/i, "")}.log.md`;
}

/**
 * 同目录三文件配对之一：向 <name>.log.md 追加一条确定性成长记录。
 * 首次创建时补一行标题，之后只追加，不改写历史。
 */
async function appendGrowthLog(target, entry) {
  const logPath = logMdPathOf(target);
  try {
    await fs.mkdir(path.dirname(logPath), { recursive: true });
    let exists = true;
    try {
      await fs.access(logPath);
    } catch {
      exists = false;
    }
    const line = formatGrowthLogEntry(entry);
    if (!exists) {
      const name = path.basename(logPath).replace(/\.log\.md$/i, "");
      await fs.appendFile(logPath, `# 成长记录｜${name}\n\n${line}`, "utf8");
    } else {
      await fs.appendFile(logPath, line, "utf8");
    }
  } catch (err) {
    // 日志失败不影响画布本身已落盘的结果，但必须能在 stderr 里查到。
    console.error(`[canvas-mvp] 成长日志追加失败：${err && err.message}`);
  }
}

async function writeCanvas(target, canvas, meta, growth = null) {
  const clean = cleanStandardCanvas(canvas);
  const cleanMeta = reconcileMeta(clean, meta);
  await writeFileAtomic(target, `${JSON.stringify(clean, null, 2)}\n`);
  await writeFileAtomic(`${target}.meta.json`, `${JSON.stringify(cleanMeta, null, 2)}\n`);
  if (growth) await appendGrowthLog(target, growth);
  const stat = await fs.stat(target);
  return {
    mtimeMs: stat.mtimeMs,
    canvas: clean,
    meta: cleanMeta,
    files: {
      canvas: relOf(target),
      meta: relOf(`${target}.meta.json`),
      log: relOf(logMdPathOf(target)),
    },
  };
}

/** 时间戳守卫：外部改过就另存 .conflict.canvas，绝不覆盖原文件。 */
async function guardedWrite(target, canvas, meta, expectedMtimeMs, growth = null) {
  const stat = await statSafe(target);
  const current = stat ? stat.mtimeMs : 0;
  if (typeof expectedMtimeMs === "number" && Number.isFinite(expectedMtimeMs)
    && Math.abs(current - expectedMtimeMs) > 2) {
    const conflictPath = `${target.replace(/\.canvas$/i, "")}.conflict.canvas`;
    const written = await writeCanvas(conflictPath, canvas, meta, null);
    return { saved: false, conflict: true, conflictPath, latestMtimeMs: current, ...written };
  }
  const written = await writeCanvas(target, canvas, meta, growth);
  return { saved: true, conflict: false, conflictPath: "", latestMtimeMs: written.mtimeMs, ...written };
}

async function appendLog(entry) {
  try {
    await fs.mkdir(path.dirname(LOG_PATH), { recursive: true });
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
    await fs.appendFile(LOG_PATH, `${line}\n`, "utf8");
  } catch (err) {
    console.error(`[canvas-mvp] 侦探日志写入失败：${err && err.message}`);
  }
}

function textBlock(text) {
  return { type: "text", text };
}

function fail(message) {
  return { content: [textBlock(message)], isError: true };
}

function detectiveOf(canvas, meta) {
  const result = analyzeCanvas(canvas, {}, meta || null);
  return { ...result.snapshot, questions: result.questions };
}

/** 卡片首行标题，给状态摘要与提案摘要共用。 */
function firstLineOf(node) {
  const line = String(node?.text || node?.label || node?.file || "").split("\n").find((s) => s.trim());
  const text = String(line || "").replace(/^#+\s*/, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/** 按码位计正文长度：中文一个字算 1，不让半个表情或代理对逃过预算。 */
function charLen(text) {
  return Array.from(String(text ?? "")).length;
}

/** 锁卡红线：任何执行分支碰到 locked: true 的节点都直接抛错，不做任何写入。 */
function assertUnlocked(meta, id) {
  const entry = meta && meta.nodesMeta ? meta.nodesMeta[id] : null;
  if (entry && entry.locked === true) {
    throw new Error(`节点 ${id} 已被本人锁定（locked: true），机器人不得改写或删除。请先由人自己解锁。`);
  }
}

/** 从节点载荷里挑出允许落进扩展元数据的字段（不会写进 .canvas）。 */
function nodeMetaPatchOf(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  if (ROLES.includes(raw.role)) out.role = raw.role;
  if (raw.isFocus === true) out.isFocus = true;
  if (FRONTIER_STATUSES.includes(raw.frontierStatus)) out.frontierStatus = raw.frontierStatus;
  if (typeof raw.frontierId === "string" && raw.frontierId) out.frontierId = raw.frontierId;
  if (Array.isArray(raw.dependsOn)) out.dependsOn = raw.dependsOn.filter((id) => typeof id === "string" && id);
  if (typeof raw.recommended === "boolean") out.recommended = raw.recommended;
  if (typeof raw.cost === "string" && raw.cost.trim()) out.cost = raw.cost.replace(/\s+/g, " ").trim().slice(0, 120);
  if (typeof raw.foldedGroupId === "string") out.foldedGroupId = raw.foldedGroupId;
  if (ARCHIVE_TIERS.includes(raw.archiveTier)) out.archiveTier = raw.archiveTier;
  if (raw.origin && typeof raw.origin === "object") {
    out.origin = { kind: String(raw.origin.kind || "ai"), ref: String(raw.origin.ref || "") };
  }
  if (typeof raw.locked === "boolean") out.locked = raw.locked;
  if (typeof raw.verifiedAt === "string") out.verifiedAt = raw.verifiedAt;
  if (typeof raw.stale === "boolean") out.stale = raw.stale;
  return out;
}

function summaryLine(canvasPath, data, detective) {
  const s = makeSummary(data.canvas);
  const alertText = detective.alerts.length
    ? `${detective.alerts.length} 条红线 · ${detective.alerts.map((a) => a.code).join("、")}`
    : "未触发红线";
  return `画布 ${canvasPath}｜${s.nodeCount} 节点 · ${s.edgeCount} 连线 · ${s.groupCount} 分组｜侦探：${alertText}`;
}

async function readAppHtml() {
  try {
    return await fs.readFile(APP_HTML_PATH, "utf8");
  } catch {
    return "<!doctype html><meta charset=\"utf-8\"><title>教学工作画布</title><p>尚未构建界面：请先运行 npm run build。</p>";
  }
}

/** 递归列出工作区里的 .canvas（最多下探两层，跳过隐藏目录与依赖目录）。 */
async function listCanvasFiles(dir, depth = 2) {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth > 0) out.push(...(await listCanvasFiles(full, depth - 1)));
      continue;
    }
    if (!/\.canvas$/i.test(entry.name)) continue;
    const stat = await statSafe(full);
    out.push({
      path: relOf(full),
      name: entry.name,
      bytes: stat ? stat.size : 0,
      mtimeMs: stat ? stat.mtimeMs : 0,
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

// —— 服务 ——

const server = new McpServer({ name: "canvas-mvp", version: "1.2.0" });

registerAppResource(
  server,
  "教学工作画布",
  APP_URI,
  {
    description: "单文件画布界面：光学纸面卡片、六分区骨架、暗线侦探",
    mimeType: RESOURCE_MIME_TYPE,
    _meta: { ui: { prefersBorder: false } },
  },
  async (uri) => ({
    contents: [{
      uri: uri.toString(),
      mimeType: RESOURCE_MIME_TYPE,
      text: await readAppHtml(),
      _meta: { ui: { prefersBorder: false } },
    }],
  }),
);

const APP_META = { ui: { resourceUri: APP_URI } };

registerAppTool(
  server,
  "open_canvas",
  {
    title: "教学工作画布",
    description: "在右侧辅助栏打开工作区里的 .canvas 教学工作画布，返回画布摘要与侦探快照。画布文件还不存在时不写盘，只返回 1 张问题锚点卡的单锚点起手建议（不再默认铺六分区）。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，可相对工作区根目录；省略则打开默认实战测试画布"),
      title: z.string().optional().describe("仅当画布文件不存在时生效：问题锚点卡的标题"),
      criteria: z.array(z.string()).optional().describe("仅当画布文件不存在时生效：锚点卡上「判定通过的条件」若干条"),
    },
    _meta: {
      ...APP_META,
      "com.google.antigravity/ui": {
        entrypoints: [{ type: "aux_pane", title: "教学工作画布", hideFloatingComposer: true }],
      },
    },
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const canvasPath = relOf(target);
      const detective = detectiveOf(data.canvas, data.meta);
      const summary = makeSummary(data.canvas);
      const structured = {
        canvasPath,
        mtimeMs: data.mtimeMs,
        nodeCount: summary.nodeCount,
        edgeCount: summary.edgeCount,
        summary,
        detective,
      };
      const inline = JSON.stringify({ canvas: data.canvas, meta: data.meta });
      if (inline.length < INLINE_DATA_LIMIT) {
        structured.initialData = { canvas: data.canvas, meta: data.meta };
      }
      // 画布文件还不存在时，不偷偷写盘，只交出「单锚点起手」的建议稿，由人决定要不要落。
      if (!data.exists) {
        const seed = buildAnchorSeed(args && args.title, args && args.criteria);
        structured.seed = seed;
        structured.initialData = { canvas: { nodes: seed.nodes, edges: seed.edges }, meta: seed.meta };
      }
      await appendLog({
        kind: "open",
        canvasPath,
        nodeCount: summary.nodeCount,
        edgeCount: summary.edgeCount,
        alerts: detective.alerts.map((a) => a.code),
      });
      const head = data.exists
        ? summaryLine(canvasPath, data, detective)
        : `画布 ${canvasPath} 还不存在（未写盘）。已备好单锚点起手稿：1 张问题锚点卡，不铺六分区。用 apply_layout_ops 落第一笔。`;
      return {
        content: [textBlock(head)],
        structuredContent: structured,
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "patch_canvas_nodes",
  {
    title: "改画布节点",
    description: "按 ID 增改删画布节点并同步扩展元数据；写盘前校验修改时间戳，冲突时另存不覆盖。已锁定（locked: true）的节点一律物理拒写，删也不行。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
      upsertNodes: z.array(z.record(z.any())).optional().describe("要新增或更新的节点数组，字段同 JSON Canvas 1.0；可另带 role、frontierStatus 等扩展字段，只会落进 meta"),
      deleteNodeIds: z.array(z.string()).optional().describe("要删除的节点 ID（锁卡会被拒绝）"),
      nodesMetaPatch: z.record(z.any()).optional().describe("按节点 ID 合并的扩展元数据，如 role、locked"),
      expectedMtimeMs: z.number().optional().describe("前端读到的文件时间戳，用于防覆盖"),
    },
    _meta: APP_META,
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const touched = [];
      const deleteIds = (args && args.deleteNodeIds) || [];
      for (const id of deleteIds) assertUnlocked(data.meta, id);
      for (const raw of (args && args.upsertNodes) || []) {
        const existing = raw && raw.id ? getNode(data.canvas, raw.id) : null;
        // 改写已存在的锁卡：无论什么权限都拒，锁只由人自己解。
        if (existing) assertUnlocked(data.meta, existing.id);
        const node = upsertNode(data.canvas, raw);
        const entry = { ...(data.meta.nodesMeta[node.id] || {}) };
        for (const [key, value] of Object.entries(nodeMetaPatchOf(raw))) entry[key] = value;
        if (Object.keys(entry).length) data.meta.nodesMeta[node.id] = entry;
        touched.push(node.id);
      }
      if (args && args.nodesMetaPatch) {
        for (const [id, patch] of Object.entries(args.nodesMetaPatch)) {
          data.meta.nodesMeta[id] = { ...(data.meta.nodesMeta[id] || {}), ...(patch || {}) };
        }
      }
      const removed = removeNodes(data.canvas, (args && args.deleteNodeIds) || []);
      for (const id of removed.removedNodes) delete data.meta.nodesMeta[id];
      for (const id of removed.removedEdges) delete data.meta.edgesMeta[id];

      const expected = typeof (args && args.expectedMtimeMs) === "number" ? args.expectedMtimeMs : data.mtimeMs;
      const result = await guardedWrite(target, data.canvas, data.meta, expected, {
        action: "改画布节点",
        changedNodes: touched.length + removed.removedNodes.length,
        at: new Date().toISOString(),
        note: `更新 ${touched.length} 张 / 删除 ${removed.removedNodes.length} 张`,
      });
      const canvasPath = relOf(target);

      if (result.conflict) {
        await appendLog({ kind: "conflict", canvasPath, tool: "patch_canvas_nodes", conflictPath: relOf(path.resolve(result.conflictPath)) });
        return {
          content: [textBlock(`检测到外部修改，已另存到 ${relOf(path.resolve(result.conflictPath))}，原文件未动。请重新加载最新画布。`)],
          structuredContent: {
            canvasPath,
            conflict: true,
            conflictPath: relOf(path.resolve(result.conflictPath)),
            latestMtimeMs: result.latestMtimeMs,
            aiHighlightIds: [],
          },
        };
      }

      const detective = detectiveOf(result.canvas);
      await appendLog({
        kind: "patch_nodes",
        canvasPath,
        upserted: touched.length,
        deleted: removed.removedNodes.length,
        alerts: detective.alerts.map((a) => a.code),
      });
      const summary = makeSummary(result.canvas);
      return {
        content: [textBlock(`节点已写入：更新 ${touched.length} 张，删除 ${removed.removedNodes.length} 张。`)],
        structuredContent: {
          canvasPath,
          mtimeMs: result.mtimeMs,
          nodeCount: summary.nodeCount,
          edgeCount: summary.edgeCount,
          aiHighlightIds: touched,
          detective,
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "patch_canvas_edges",
  {
    title: "改画布连线",
    description: "按 ID 增改删连线，可把线路切到主线折线或联想轻弧线；同样做时间戳守卫。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
      upsertEdges: z.array(z.record(z.any())).optional().describe("要新增或更新的连线数组，字段同 JSON Canvas 1.0"),
      deleteEdgeIds: z.array(z.string()).optional().describe("要删除的连线 ID"),
      edgesMetaPatch: z.record(z.any()).optional().describe("按连线 ID 合并的扩展元数据，如 route"),
      expectedMtimeMs: z.number().optional().describe("前端读到的文件时间戳，用于防覆盖"),
    },
    _meta: APP_META,
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const touched = [];
      for (const raw of (args && args.upsertEdges) || []) {
        const edge = upsertEdge(data.canvas, raw);
        const entry = { ...(data.meta.edgesMeta[edge.id] || {}) };
        if (raw && (raw.route === "ortho" || raw.route === "curve")) entry.route = raw.route;
        if (Object.keys(entry).length) data.meta.edgesMeta[edge.id] = entry;
        touched.push(edge.id);
      }
      if (args && args.edgesMetaPatch) {
        for (const [id, patch] of Object.entries(args.edgesMetaPatch)) {
          data.meta.edgesMeta[id] = { ...(data.meta.edgesMeta[id] || {}), ...(patch || {}) };
        }
      }
      const removed = removeEdges(data.canvas, (args && args.deleteEdgeIds) || []);
      const expected = typeof (args && args.expectedMtimeMs) === "number" ? args.expectedMtimeMs : data.mtimeMs;
      const result = await guardedWrite(target, data.canvas, data.meta, expected, {
        action: "改画布连线",
        changedNodes: 0,
        at: new Date().toISOString(),
        note: `连线更新 ${touched.length} 条 / 删除 ${removed.removedEdges.length} 条`,
      });
      const canvasPath = relOf(target);

      if (result.conflict) {
        await appendLog({ kind: "conflict", canvasPath, tool: "patch_canvas_edges" });
        return {
          content: [textBlock(`检测到外部修改，已另存到 ${relOf(path.resolve(result.conflictPath))}，原文件未动。`)],
          structuredContent: {
            canvasPath,
            conflict: true,
            conflictPath: relOf(path.resolve(result.conflictPath)),
            latestMtimeMs: result.latestMtimeMs,
            aiHighlightIds: [],
          },
        };
      }

      await appendLog({
        kind: "patch_edges",
        canvasPath,
        upserted: touched.length,
        deleted: removed.removedEdges.length,
      });
      const summary = makeSummary(result.canvas);
      return {
        content: [textBlock(`连线已写入：更新 ${touched.length} 条，删除 ${removed.removedEdges.length} 条。`)],
        structuredContent: {
          canvasPath,
          mtimeMs: result.mtimeMs,
          nodeCount: summary.nodeCount,
          edgeCount: summary.edgeCount,
          aiHighlightIds: [],
          detective: detectiveOf(result.canvas, result.meta),
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "apply_six_zone_template",
  {
    title: "铺开六分区母版",
    description: "按需手动铺开 G0 导航条与区 1~区 5 标准解题骨架（新建画布默认不再自动铺）。可选在旁边追加或清空后重铺。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
      mode: z.enum(["append", "reset"]).optional().describe("append 在旁边追加（默认），reset 清空后重铺"),
    },
    _meta: APP_META,
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const mode = (args && args.mode) || "append";
      let canvas = data.canvas;
      let meta = data.meta;
      if (mode === "reset") {
        canvas = { nodes: [], edges: [] };
        meta = createEmptyMeta();
      }
      const tpl = buildSixZoneTemplate(canvas);
      canvas.nodes.push(...tpl.nodes);
      canvas.edges.push(...tpl.edges);
      Object.assign(meta.nodesMeta, tpl.meta.nodesMeta);
      Object.assign(meta.edgesMeta, tpl.meta.edgesMeta);

      const result = await guardedWrite(target, canvas, meta, data.mtimeMs, {
        action: "铺开六分区母版",
        changedNodes: tpl.nodes.length,
        at: new Date().toISOString(),
        note: `模式 ${mode}`,
      });
      const canvasPath = relOf(target);
      if (result.conflict) {
        await appendLog({ kind: "conflict", canvasPath, tool: "apply_six_zone_template" });
        return {
          content: [textBlock(`检测到外部修改，母版已另存到 ${relOf(path.resolve(result.conflictPath))}。`)],
          structuredContent: {
            canvasPath,
            conflict: true,
            conflictPath: relOf(path.resolve(result.conflictPath)),
            aiHighlightIds: [],
          },
        };
      }

      const summary = makeSummary(result.canvas);
      const detective = detectiveOf(result.canvas, result.meta);
      await appendLog({ kind: "template", canvasPath, mode, nodeCount: summary.nodeCount });
      return {
        content: [textBlock(`六分区母版已铺开：${summary.groupCount} 个分区，${summary.cards} 张起始卡。`)],
        structuredContent: {
          canvasPath,
          mtimeMs: result.mtimeMs,
          mode,
          nodeCount: summary.nodeCount,
          edgeCount: summary.edgeCount,
          aiHighlightIds: tpl.nodes.filter((n) => n.type !== "group").map((n) => n.id),
          detective,
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "get_detective_report",
  {
    title: "拿侦探报告",
    description: "只读返回四条红线的检测快照与最多 3 条带原文的追问，并追加一条观察日志。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
    },
    _meta: APP_META,
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const result = analyzeCanvas(data.canvas, {}, data.meta);
      const canvasPath = relOf(target);
      const snap = { ...result.snapshot, questions: result.questions };
      const lines = [
        `画布 ${canvasPath}｜卡片 ${snap.total} 张｜左 ${snap.left} · 右 ${snap.right}`,
        ...(snap.metrics || []).map((m) => `${m.code} ${m.label}：${m.value}`),
        snap.alerts.length ? `红线：${snap.alerts.map((a) => `${a.code}（${a.title}）`).join("；")}` : "红线：未触发",
        ...result.questions.map((q, i) => `追问 ${i + 1}：${q.text}`),
      ];
      await appendLog({ kind: "report", canvasPath, alerts: snap.alerts.map((a) => a.code), questions: result.questions.length });
      return {
        content: [textBlock(lines.join("\n"))],
        structuredContent: { canvasPath, snapshot: snap, alerts: snap.alerts, questions: result.questions },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

// —— 应用专用工具（仅界面可调） ——

const APP_ONLY_META = { ui: { resourceUri: APP_URI, visibility: ["app"] } };

registerAppTool(
  server,
  "app_load_canvas",
  {
    title: "读整张画布",
    description: "返回画布全量节点、扩展元数据、修改时间戳与侦探快照。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const summary = makeSummary(data.canvas);
      return {
        content: [textBlock(`已读取 ${relOf(target)}：${summary.nodeCount} 节点 · ${summary.edgeCount} 连线`)],
        structuredContent: {
          canvasPath: relOf(target),
          canvas: data.canvas,
          meta: data.meta,
          mtimeMs: data.mtimeMs,
          summary,
          detective: detectiveOf(data.canvas, data.meta),
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "app_save_canvas",
  {
    title: "存整张画布",
    description: "按时间戳守卫写盘：外部改过就生成 .conflict.canvas，绝不覆盖原文件。写盘同时向同目录 .log.md 追加一条成长记录。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
      canvas: z.record(z.any()).describe("完整画布对象，含 nodes 与 edges"),
      meta: z.record(z.any()).optional().describe("扩展元数据"),
      expectedMtimeMs: z.number().optional().describe("打开画布时拿到的修改时间戳"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      if (!args || !args.canvas) return fail("缺少 canvas 参数");
      const target = resolveCanvasPath(args.canvasPath);
      const nodeCount = Array.isArray(args.canvas.nodes) ? args.canvas.nodes.length : 0;
      const result = await guardedWrite(target, args.canvas, args.meta || createEmptyMeta(), args.expectedMtimeMs, {
        action: "人手动保存整张画布",
        changedNodes: nodeCount,
        at: new Date().toISOString(),
      });
      const canvasPath = relOf(target);

      if (result.conflict) {
        const conflictPath = relOf(path.resolve(result.conflictPath));
        await appendLog({ kind: "conflict", canvasPath, tool: "app_save_canvas", conflictPath });
        return {
          content: [textBlock(`检测到外部修改，已另存到 ${conflictPath}`)],
          structuredContent: {
            saved: false,
            conflict: true,
            canvasPath,
            conflictPath,
            latestMtimeMs: result.latestMtimeMs,
          },
        };
      }

      const summary = makeSummary(result.canvas);
      const detective = detectiveOf(result.canvas, result.meta);
      await appendLog({ kind: "save", canvasPath, nodeCount: summary.nodeCount, edgeCount: summary.edgeCount });
      return {
        content: [textBlock(`已保存 ${canvasPath}：${summary.nodeCount} 节点 · ${summary.edgeCount} 连线`)],
        structuredContent: {
          saved: true,
          conflict: false,
          canvasPath,
          mtimeMs: result.mtimeMs,
          nodeCount: summary.nodeCount,
          edgeCount: summary.edgeCount,
          meta: result.meta,
          detective,
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "app_read_vault_asset",
  {
    title: "读工作区静态资源",
    description: "安全代理读取工作区内图片（转 Base64 数据地址）或 Markdown 文本，严防路径穿越。",
    inputSchema: {
      filePath: z.string().describe("相对工作区根目录的文件路径"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const target = resolveVaultFile(args && args.filePath);
      const stat = await statSafe(target);
      if (!stat) return fail(`文件不存在：${args.filePath}`);
      const ext = path.extname(target).toLowerCase();

      if (IMAGE_MIME[ext]) {
        if (stat.size > IMAGE_LIMIT) {
          return fail(`图片超过 4 MiB 上限（${(stat.size / 1024 / 1024).toFixed(1)} MiB）`);
        }
        const buf = await fs.readFile(target);
        return {
          content: [textBlock(`已读取图片 ${relOf(target)}`)],
          structuredContent: {
            filePath: relOf(target),
            kind: "image",
            mimeType: IMAGE_MIME[ext],
            bytes: stat.size,
            dataUri: `data:${IMAGE_MIME[ext]};base64,${buf.toString("base64")}`,
          },
        };
      }

      if (VIDEO_MIME[ext]) {
        if (stat.size > VIDEO_LIMIT) {
          return fail(`短视频超过 15 MiB 上限（当前 ${(stat.size / 1024 / 1024).toFixed(1)} MiB），请先压缩或截短再拖入`);
        }
        const buf = await fs.readFile(target);
        return {
          content: [textBlock(`已读取短视频 ${relOf(target)}`)],
          structuredContent: {
            filePath: relOf(target),
            kind: "video",
            mimeType: VIDEO_MIME[ext],
            bytes: stat.size,
            dataUri: `data:${VIDEO_MIME[ext]};base64,${buf.toString("base64")}`,
          },
        };
      }

      if (TEXT_MIME[ext]) {
        const raw = await fs.readFile(target, "utf8");
        const truncated = raw.length > TEXT_LIMIT;
        return {
          content: [textBlock(`已读取文本 ${relOf(target)}${truncated ? "（已截断）" : ""}`)],
          structuredContent: {
            filePath: relOf(target),
            kind: "text",
            mimeType: TEXT_MIME[ext],
            bytes: stat.size,
            truncated,
            text: truncated ? raw.slice(0, TEXT_LIMIT) : raw,
          },
        };
      }

      return fail(`不支持的文件类型：${ext || "无扩展名"}`);
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "app_import_asset",
  {
    title: "导入本地素材",
    description: "把界面拖进来的图片、文本或短视频写进工作区 assets/ 目录，文件名经过清洗，杜绝路径穿越。",
    inputSchema: {
      filename: z.string().describe("原始文件名，中间目录成分会被丢弃"),
      mimeType: z.string().optional().describe("浏览器给出的 MIME，仅作参考，最终按扩展名判定"),
      base64: z.string().describe("文件二进制的 base64，可带 data: 前缀"),
      canvasPath: z.string().optional().describe("落点所在画布路径，仅用于观察日志"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const filename = String((args && args.filename) || "").trim();
      if (!filename) return fail("缺少文件名");
      const base = path.basename(filename.replace(/\\/g, "/"));
      const ext = path.extname(base).toLowerCase();
      const kind = kindOfExt(ext);
      if (!kind) {
        return fail(`不支持的文件格式：${ext || "无扩展名"}。可拖入图片 .png/.jpg/.jpeg/.webp/.gif/.svg、文本 .md/.txt、短视频 .mp4/.webm`);
      }
      const rawBase64 = typeof (args && args.base64) === "string" ? args.base64 : "";
      if (!rawBase64) return fail("缺少文件内容（base64 为空）");
      const buf = Buffer.from(rawBase64.replace(/^data:[^;]*(;charset=[^;]+)?;base64,/i, ""), "base64");
      if (!buf.length) return fail("文件内容解码后为空，请重试");

      const limit = kind === "video" ? VIDEO_LIMIT : kind === "text" ? IMPORT_TEXT_LIMIT : IMAGE_LIMIT;
      if (buf.length > limit) {
        const label = kind === "video" ? "短视频" : kind === "text" ? "文本" : "图片";
        return fail(`${label}超过 ${mbLabel(limit)} 上限（当前 ${(buf.length / 1024 / 1024).toFixed(2)} MiB），请压缩或换小文件`);
      }

      const dir = path.join(VAULT_ROOT, ASSET_DIR);
      await fs.mkdir(dir, { recursive: true });
      const safeName = sanitizeAssetName(base, ext);
      let target = path.join(dir, safeName);
      const inside = path.relative(dir, target);
      if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) {
        return fail("文件名清洗后越出 assets 目录");
      }
      if (await statSafe(target)) {
        const stem = safeName.slice(0, safeName.length - ext.length);
        target = path.join(dir, `${stem}-${Date.now()}${ext}`);
      }
      await fs.writeFile(target, buf);

      const filePath = relOf(target);
      await appendLog({
        kind: "import_asset",
        filePath,
        assetKind: kind,
        bytes: buf.length,
        canvasPath: (args && args.canvasPath) || relOf(path.resolve(VAULT_ROOT, DEFAULT_CANVAS)),
      });
      return {
        content: [textBlock(`已导入 ${filePath}（${(buf.length / 1024).toFixed(1)} KiB）`)],
        structuredContent: { filePath, kind, bytes: buf.length, mimeType: mimeOf(ext) },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "app_list_canvases",
  {
    title: "列工作区画布",
    description: "列出工作区里的 .canvas 文件，供界面切换画布与新建空白画布时对照。",
    inputSchema: {
      folder: z.string().optional().describe("相对工作区的子目录，省略则列整个工作区"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const dir = args && args.folder ? resolveVaultFile(args.folder) : VAULT_ROOT;
      const canvases = await listCanvasFiles(dir, 2);
      return {
        content: [textBlock(`工作区共 ${canvases.length} 张画布：${canvases.map((c) => c.path).join("、") || "（空）"}`)],
        structuredContent: { folder: relOf(dir) || ".", canvases, count: canvases.length },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

// —— 第 1 页玄关：工作区主题匣总览、本地技能扫描与建匣 ——

/** 主题匣目录里不放这些：资源库、依赖目录与技能目录本身。 */
const OVERVIEW_SKIP_DIRS = new Set(["assets", "skills", ".skills", "node_modules"]);
const SKILL_DIR_NAMES = ["skills", ".skills"];

/** 工作区内的相对路径守卫：越界一律抛错，绝不落到工作区外。 */
function resolveVaultPath(input) {
  try {
    return resolveVaultFile(input);
  } catch {
    throw new Error(`主题匣路径越出工作区根目录：${input}`);
  }
}

async function readTextSafe(target) {
  try {
    return await fs.readFile(target, "utf8");
  } catch {
    return "";
  }
}

/** 知识卡取标题：先认 YAML 头里的 title，再认一级标题，都没有就退回文件名。 */
function headingOf(markdown) {
  const raw = String(markdown || "");
  const headMatch = raw.match(/^---[\s\S]*?\btitle:\s*["']?(.+?)["']?\s*$/m);
  const hashMatch = raw.match(/^#\s+(.+)$/m);
  const line = String((hashMatch && hashMatch[1]) || (headMatch && headMatch[1]) || "")
    .replace(/[#*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return "";
  return line.length > 42 ? `${line.slice(0, 42)}…` : line;
}

/** 知识卡三章节的别名表：中英两套写法都认，key 顺序就是 WHY → HOW → BOUNDARY。 */
const CARD_SECTIONS = {
  whatSolved: ["解决什么", "破局因果", "why"],
  howTo: ["怎么做", "最小动作", "how"],
  boundary: ["适用边界", "边界", "boundary"],
};

/** 小标题归到哪一栏：认不出就返回空串，不硬塞。 */
function sectionKeyOf(heading) {
  const text = String(heading || "").replace(/[#*`]/g, "").replace(/\s+/g, "").toLowerCase();
  if (!text) return "";
  for (const [key, aliases] of Object.entries(CARD_SECTIONS)) {
    if (aliases.some((alias) => text.includes(alias))) return key;
  }
  return "";
}

/** 知识卡正文按 `## 小标题` 切段；顺带兼容 `- 解决什么：…` 这种单行旧写法。 */
function parseCardSections(markdown) {
  const out = { whatSolved: "", howTo: "", boundary: "" };
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const bucket = { whatSolved: [], howTo: [], boundary: [] };
  let current = "";
  for (const line of lines) {
    const head = line.match(/^##\s+(.+?)\s*$/);
    if (head) {
      current = sectionKeyOf(head[1]);
      continue;
    }
    if (/^#\s+/.test(line)) {
      current = "";
      continue;
    }
    if (!current) continue;
    bucket[current].push(line);
  }
  for (const key of Object.keys(out)) out[key] = bucket[key].join("\n").trim();
  if (!out.whatSolved || !out.howTo || !out.boundary) {
    for (const line of lines) {
      const bullet = line.match(/^\s*[-*]\s*([^：:]{2,10})[：:]\s*(.+)$/);
      if (!bullet) continue;
      const key = sectionKeyOf(bullet[1]);
      if (key && !out[key]) out[key] = bullet[2].trim();
    }
  }
  return out;
}

/** YAML 头只取用得到的几个键：标题、归档时间与标签。 */
function frontMatterOf(markdown) {
  const raw = String(markdown || "").replace(/\r\n/g, "\n");
  const hit = raw.match(/^---\n([\s\S]*?)\n---/);
  const map = {};
  if (!hit) return map;
  for (const line of hit[1].split("\n")) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!kv) continue;
    map[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return map;
}

/** 标签：`["flex", "高度"]` 与 `flex, 高度` 两种写法都吃。 */
function tagsOf(value) {
  const raw = String(value || "").trim();
  if (!raw) return [];
  return raw
    .replace(/^\[|\]$/g, "")
    .split(/[,，]/)
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean)
    .slice(0, 6);
}

/** 一张 .card.md 回读成三栏 + 标签 + 归档时间。 */
async function readCardInfo(absPath) {
  const raw = await readTextSafe(absPath);
  const front = frontMatterOf(raw);
  const sections = parseCardSections(raw);
  return {
    title: headingOf(raw),
    whatSolved: sections.whatSolved,
    howTo: sections.howTo,
    boundary: sections.boundary,
    archivedAt: front.archivedAt || front.archived_at || "",
    tags: tagsOf(front.tags),
  };
}

function stemOf(filePath) {
  return String(filePath || "")
    .split("/").pop()
    .replace(/\.card\.md$/i, "")
    .replace(/\.canvas$/i, "");
}

/** 文件名自带 `06 ·` 这种编号：编号优先留着，别被锚点里另写的标题盖掉。 */
function hasSerialPrefix(text) {
  return /^\d{1,3}\s*[·・.、:：-]/.test(String(text || "").trim());
}

/** 画布首张锚点卡：按内存里的坐标从左上角取第一张，给思考中的卡兜一句摘要。 */
async function readCanvasDraft(absPath) {
  const raw = await readTextSafe(absPath);
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { title: "", summary: "" };
  }
  const nodes = Array.isArray(parsed && parsed.nodes) ? parsed.nodes : [];
  const texts = nodes
    .filter((node) => node && typeof node.text === "string" && node.text.trim())
    .sort((a, b) => (
      (Number(a.y) || 0) - (Number(b.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0)
    ));
  const first = texts[0];
  if (!first) return { title: "", summary: "" };
  const lines = first.text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^#{1,6}\s*/, "").replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);
  const title = (lines[0] || "").slice(0, 42);
  const summary = lines.slice(1).join(" ").replace(/\s+/g, " ").trim().slice(0, 64);
  return { title, summary };
}

/** 技能文件摘要：跳过标题行与 YAML 头，取第一句能读的话。 */
function summaryOf(raw) {
  const lines = String(raw || "").split("\n");
  let inFront = false;
  for (const line of lines) {
    const text = line.trim();
    if (!text) continue;
    if (text === "---") { inFront = !inFront; continue; }
    if (inFront) continue;
    if (text.startsWith("#")) continue;
    if (/^[-*]\s*$/.test(text)) continue;
    const clean = text.replace(/^[-*]\s*/, "").replace(/[`*]/g, "").trim();
    if (!clean) continue;
    return clean.length > 120 ? `${clean.slice(0, 120)}…` : clean;
  }
  return "";
}

/** 一个目录里（可下探两层）的 .canvas 与 .card.md，扫描时就顺手读回内容。 */
async function collectTopicFiles(dirAbs, depth = 2) {
  const canvases = [];
  const cards = [];
  let entries = [];
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return { canvases, cards };
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      if (depth <= 0) continue;
      const nested = await collectTopicFiles(full, depth - 1);
      canvases.push(...nested.canvases);
      cards.push(...nested.cards);
      continue;
    }
    const stat = await statSafe(full);
    const mtimeMs = stat ? stat.mtimeMs : 0;
    if (/\.canvas$/i.test(entry.name)) {
      canvases.push({ path: relOf(full), title: entry.name.replace(/\.canvas$/i, ""), mtimeMs });
    } else if (/\.card\.md$/i.test(entry.name)) {
      const info = await readCardInfo(full);
      cards.push({
        path: relOf(full),
        title: info.title || entry.name.replace(/\.card\.md$/i, ""),
        mtimeMs,
        whatSolved: info.whatSolved,
        howTo: info.howTo,
        boundary: info.boundary,
        archivedAt: info.archivedAt,
        tags: info.tags,
      });
    }
  }
  return { canvases, cards };
}

/**
 * 主题匣条目：知识卡三栏回读 + 同名画布配对。
 * 已有 .card.md 的画布不再单独算一张「无头绪空卡」，它跟着那张卡一起出现。
 */
async function topicItemsOf(canvases, cards) {
  const canvasByStem = new Map(canvases.map((item) => [stemOf(item.path), item]));
  const cardByStem = new Map(cards.map((item) => [stemOf(item.path), item]));
  const items = [];

  for (const card of cards) {
    const paired = canvasByStem.get(stemOf(card.path));
    items.push({
      kind: "card",
      title: card.title,
      path: card.path,
      mtimeMs: card.mtimeMs,
      whatSolved: card.whatSolved,
      howTo: card.howTo,
      boundary: card.boundary,
      archivedAt: card.archivedAt,
      tags: card.tags,
      pairedCanvasPath: paired ? paired.path : "",
    });
  }

  for (const canvas of canvases) {
    const stem = stemOf(canvas.path);
    const card = cardByStem.get(stem);
    const draft = card ? { title: "", summary: "" } : await readCanvasDraft(path.resolve(VAULT_ROOT, canvas.path));
    const draftTitle = hasSerialPrefix(canvas.title) ? canvas.title : (draft.title || canvas.title);
    items.push({
      kind: "canvas",
      title: card ? card.title : draftTitle,
      path: canvas.path,
      mtimeMs: canvas.mtimeMs,
      draftSummary: draft.summary,
      pairedCanvasPath: canvas.path,
      archivedCardPath: card ? card.path : "",
    });
  }

  return items.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/** 主题匣汇总：封存（.card.md）与待破（.canvas）两笔账分开放，前端直接读。 */
function folderEntryOf(folderId, title, items) {
  return {
    folderId,
    title,
    sealedCount: items.filter((item) => item.kind === "card").length,
    activeCount: items.filter((item) => item.kind === "canvas").length,
    latestCardTitle: items.length ? items[0].title : "",
    items,
  };
}

/** 技能目录扫描：.skill.md 与 .layout.json 都当可复用方法收进来。 */
async function scanSkillDir(dirAbs, depth = 2) {
  const out = [];
  let entries = [];
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      if (depth <= 0) continue;
      out.push(...(await scanSkillDir(full, depth - 1)));
      continue;
    }
    const isSkill = /\.skill\.md$/i.test(entry.name);
    const isLayout = /\.layout\.json$/i.test(entry.name);
    if (!isSkill && !isLayout) continue;
    const stat = await statSafe(full);
    const raw = await readTextSafe(full);
    let summary = "";
    if (isSkill) {
      summary = summaryOf(raw);
    } else {
      try {
        const parsed = JSON.parse(raw);
        const nodes = Array.isArray(parsed && parsed.nodes) ? parsed.nodes.length : 0;
        summary = nodes ? `布局模板：${nodes} 个节点，点开可照它起一张新画布` : "布局模板：骨架文件";
      } catch {
        summary = "布局模板：JSON 暂时读不动，点开看原文";
      }
    }
    out.push({
      id: relOf(full),
      name: entry.name.replace(/\.skill\.md$/i, "").replace(/\.layout\.json$/i, ""),
      kind: isSkill ? "skill" : "layout",
      path: relOf(full),
      summary: summary || "（这份文件还没写摘要）",
      mtimeMs: stat ? stat.mtimeMs : 0,
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

registerAppTool(
  server,
  "app_list_workspace_overview",
  {
    title: "总览工作区主题匣",
    description: [
      "扫描工作区一级文件夹与根目录画布，归并成主题匣列表：每匣给出封存数（.card.md）、待破数（.canvas）、最近一张卡名与全部条目概要。",
      "同时扫描工作区 skills/ 或 .skills/ 下的 .skill.md 与 .layout.json，作为「我的方法与技能」的只读清单。",
      "只读：不写盘、不写日志；目录尚空时返回空数组，由界面自己给示范列表。",
    ].join(""),
    inputSchema: {
      includeSkills: z.boolean().optional().describe("是否一并扫描技能目录，默认 true"),
    },
    _meta: APP_ONLY_META,
    annotations: { readOnlyHint: true },
  },
  async (args) => {
    try {
      const folders = [];

      // 根目录画布自成一只「未归匣」：不硬塞进任何主题目录。
      const rootFiles = await collectTopicFiles(VAULT_ROOT, 0);
      if (rootFiles.canvases.length || rootFiles.cards.length) {
        folders.push(folderEntryOf("", "根目录", await topicItemsOf(rootFiles.canvases, rootFiles.cards)));
      }

      const entries = await fs.readdir(VAULT_ROOT, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith(".") || OVERVIEW_SKIP_DIRS.has(entry.name)) continue;
        const dirAbs = path.join(VAULT_ROOT, entry.name);
        const found = await collectTopicFiles(dirAbs);
        if (!found.canvases.length && !found.cards.length) continue;
        folders.push(folderEntryOf(entry.name, entry.name, await topicItemsOf(found.canvases, found.cards)));
      }
      folders.sort((a, b) => {
        const at = a.items.length ? a.items[0].mtimeMs : 0;
        const bt = b.items.length ? b.items[0].mtimeMs : 0;
        if (bt !== at) return bt - at;
        return a.title.localeCompare(b.title, "zh");
      });

      let skills = [];
      if (!args || args.includeSkills !== false) {
        for (const name of SKILL_DIR_NAMES) {
          const dirAbs = path.join(VAULT_ROOT, name);
          const stat = await statSafe(dirAbs);
          if (!stat || !stat.isDirectory()) continue;
          skills = skills.concat(await scanSkillDir(dirAbs));
        }
      }

      const sealed = folders.reduce((sum, item) => sum + item.sealedCount, 0);
      const active = folders.reduce((sum, item) => sum + item.activeCount, 0);
      return {
        content: [textBlock(`工作区 ${folders.length} 只主题匣 · 封存 ${sealed} 张 · 待破 ${active} 张 · 技能 ${skills.length} 份`)],
        structuredContent: { folders, skills, vaultDir: VAULT_ROOT },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "app_create_folder_topic",
  {
    title: "新建主题匣",
    description: [
      "按名字在工作区下建一只主题匣目录，并把它初始化成能直接开画的起手包：1 张问题锚点卡的单锚点 <name>.canvas、版本 2 的 .canvas.meta.json 与同目录 .log.md。",
      "名称带路径分隔符或 .. 一律拒收，落点由工作区路径守卫再校一次；同名主题匣已存在时明确拒绝，不覆盖任何已有内容。",
    ].join(""),
    inputSchema: {
      name: z.string().describe("主题匣名称，只用在同一层目录内，不带任何路径成分"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const raw = String((args && args.name) || "").trim();
      if (!raw) return fail("主题匣名称是空的：先给它起一个自己能认出来的名字");
      if (raw.includes("..") || /[\\/]/.test(raw)) {
        return fail(`主题匣名称只能留在同一层，不能带路径分隔符或 ..：${raw}`);
      }
      const title = raw.replace(/\s+/g, " ").slice(0, 40);
      if (!title) return fail("主题匣名称清洗后是空的，换一个能读的名字");

      const dirAbs = resolveVaultPath(title);
      const canvasTarget = path.join(dirAbs, `${title}.canvas`);
      // 画布落点再走一次工作区守卫：主题目录里也不能有路径成分逃出去。
      resolveVaultFile(relOf(canvasTarget));

      const dirStat = await statSafe(dirAbs);
      if (dirStat && !dirStat.isDirectory()) {
        return fail(`同名文件已经占着这个名字，建不了主题匣：${title}`);
      }
      if (await statSafe(canvasTarget)) {
        return fail(`同名主题匣已经存在：${title}。直接点开它就行，这次没有覆盖任何内容。`);
      }

      const seed = buildAnchorSeed(title, []);
      const written = await writeCanvas(
        canvasTarget,
        { nodes: seed.nodes, edges: seed.edges },
        seed.meta,
        {
          action: "新建主题匣",
          changedNodes: seed.nodes.length,
          at: new Date().toISOString(),
          note: "起手 1 张问题锚点卡",
        },
      );
      const canvasPath = relOf(canvasTarget);
      await appendLog({ kind: "create_folder_topic", canvasPath });

      return {
        content: [textBlock(`已建主题匣 ${title}：${canvasPath}、.canvas.meta.json（version 2）与 .log.md 三件同步落盘`)],
        structuredContent: {
          folderId: title,
          title,
          canvasPath,
          mtimeMs: written.mtimeMs,
          files: written.files,
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "app_open_vault_folder",
  {
    title: "打开工作区文件夹",
    description: "在系统文件管理器里打开工作区目录；非 Windows 系统只返回路径，不强行弹窗。",
    inputSchema: {
      folder: z.string().optional().describe("相对工作区的子目录，省略则打开工作区根目录"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const target = args && args.folder ? resolveVaultFile(args.folder) : VAULT_ROOT;
      const stat = await statSafe(target);
      if (!stat || !stat.isDirectory()) return fail(`目录不存在：${relOf(target) || target}`);
      if (process.platform === "win32") {
        const child = spawn("explorer.exe", [target], { detached: true, stdio: "ignore" });
        child.unref();
        await appendLog({ kind: "open_folder", folder: target });
        return {
          content: [textBlock(`已在资源管理器打开 ${target}`)],
          structuredContent: { opened: true, folder: target },
        };
      }
      return {
        content: [textBlock(`当前系统不会自动弹窗，请手动打开：${target}`)],
        structuredContent: { opened: false, folder: target, note: "非 Windows 系统仅返回路径" },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

registerAppTool(
  server,
  "app_reload_latest_canvas",
  {
    title: "重拉磁盘最新画布",
    description: "冲突发生后重新读取磁盘当前版本，供界面切换回最新态。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const summary = makeSummary(data.canvas);
      await appendLog({ kind: "reload", canvasPath: relOf(target), nodeCount: summary.nodeCount });
      return {
        content: [textBlock(`已重拉 ${relOf(target)}`)],
        structuredContent: {
          reloaded: true,
          canvasPath: relOf(target),
          canvas: data.canvas,
          meta: data.meta,
          mtimeMs: data.mtimeMs,
          summary,
          detective: detectiveOf(data.canvas, data.meta),
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

// —— 手写收口：知识卡与画布同目录配对，一拷就全带走 ——

/** 知识卡落点：与 .canvas 同目录同源的 <stem>.card.md。 */
function knowledgeCardPathOf(target) {
  return `${target.replace(/\.canvas$/i, "")}.card.md`;
}

registerAppTool(
  server,
  "app_save_knowledge_card",
  {
    title: "手写收口成知识卡",
    description: [
      "把本人手写的「解决什么 / 怎么做 / 适用边界」写进与画布同目录配对的 <stem>.card.md。",
      "三栏任意一栏为空或只有空白就直接拒收，不接受空白过关，也不提供任何代写通道。",
      "同时回写 <name>.canvas.meta.json 的 verifiedAt 与 knowledgeCardPath，并在 <name>.log.md 追加一条只读收口记录。",
      "传 cardPath 时改为原地修订一张已存在的 .card.md（第 2 页单击三栏后落盘用），有同名画布就顺带回写元数据，没有就只改这张卡。",
    ].join(""),
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布；知识卡落在它同目录"),
      cardPath: z.string().optional().describe("原地修订已存在的 .card.md 时传它的路径，省略则按 canvasPath 同名推导"),
      title: z.string().describe("知识卡标题，本人改写后的题目"),
      whatSolved: z.string().describe("解决什么：这轮到底解决了谁的什么问题"),
      howTo: z.string().describe("怎么做：本人真实走过的步骤"),
      boundary: z.string().describe("适用边界：什么情况下这套不管用"),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    try {
      const rawCardPath = String((args && args.cardPath) || "").trim();
      let target = null;
      let cardTarget = null;
      if (rawCardPath) {
        cardTarget = resolveVaultPath(rawCardPath);
        if (!/\.card\.md$/i.test(cardTarget)) {
          return fail(`这里只改 .card.md 知识卡：${rawCardPath}`);
        }
        if (!(await statSafe(cardTarget))) {
          return fail(`没有这张知识卡：${rawCardPath}。先在画布上收口写一张，再来改它。`);
        }
        // 有同名画布就一起回写元数据；纯独立卡片没有画布，只改这一张卡。
        const paired = cardTarget.replace(/\.card\.md$/i, ".canvas");
        target = (await statSafe(paired)) ? paired : null;
      } else {
        target = resolveCanvasPath(args && args.canvasPath);
        cardTarget = knowledgeCardPathOf(target);
        // 再走一次工作区越界检查：落点必须在 vault 内，绝不写到外面去。
        resolveVaultFile(relOf(cardTarget));
      }

      const title = String((args && args.title) || "").replace(/\s+/g, " ").trim();
      const whatSolved = String((args && args.whatSolved) || "").trim();
      const howTo = String((args && args.howTo) || "").trim();
      const boundary = String((args && args.boundary) || "").trim();
      if (!title) return fail("「知识卡标题」是空的：先给这张卡起一个自己能认出来的名字");
      if (!whatSolved) return fail("「解决什么」是空的：这一栏必须本人手写，不能空白过关");
      if (!howTo) return fail("「怎么做」是空的：这一栏必须本人手写，不能空白过关");
      if (!boundary) return fail("「适用边界」是空的：这一栏必须本人手写，不能空白过关");

      const canvasPath = target ? relOf(target) : "";
      // 纯独立卡片没有配对画布：沿用原来那张卡自己记着的来源，不凭空改写来源。
      const sourceCanvas = canvasPath || (rawCardPath ? frontMatterOf(await readTextSafe(cardTarget)).sourceCanvas || "" : "");
      const archivedAt = new Date().toISOString();
      const markdown = buildKnowledgeCardMarkdown({
        title,
        sourceCanvas,
        archivedAt,
        whatSolved,
        howTo,
        boundary,
      });
      await writeFileAtomic(cardTarget, markdown);
      const cardPath = relOf(cardTarget);

      if (target) {
        const data = await readCanvas(target);
        const cleanMeta = reconcileMeta(data.canvas, {
          ...data.meta,
          verifiedAt: archivedAt,
          knowledgeCardPath: cardPath,
        });
        await writeFileAtomic(`${target}.meta.json`, `${JSON.stringify(cleanMeta, null, 2)}\n`);
        await appendGrowthLog(target, {
          action: "本人手写收口",
          changedNodes: 0,
          at: archivedAt,
          note: `知识卡 ${cardPath}`,
        });
      }
      await appendLog({ kind: "knowledge_card", canvasPath, cardPath });

      return {
        content: [textBlock(`已写入知识卡 ${cardPath}：三栏均为本人手写，未经任何代写。`)],
        structuredContent: { cardPath, verifiedAt: archivedAt, canvasPath, pairedCanvasPath: canvasPath },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

// —— 编排层新接口：只读状态摘要 + 原子批处理 ——

/** 拼出 canvas_state 的返回体：只读，不写盘、不写日志。 */
function buildCanvasState(canvasPath, data) {
  const meta = data.meta;
  const nodes = data.canvas.nodes || [];
  const metaOf = (id) => (meta.nodesMeta[id] && typeof meta.nodesMeta[id] === "object" ? meta.nodesMeta[id] : {});
  const anchors = nodes.filter((n) => metaOf(n.id).role === "anchor").map((n) => n.id);
  const frontier = nodes
    .filter((n) => metaOf(n.id).frontierStatus === "frontier")
    .map((n) => ({ id: n.id, question: firstLineOf(n), recommended: metaOf(n.id).recommended === true }));
  const blockedCount = nodes.filter((n) => metaOf(n.id).frontierStatus === "blocked").length;
  const spine = nodes.filter((n) => metaOf(n.id).role === "spine").map((n) => n.id);
  const drawers = nodes
    .filter((n) => n.type === "group" && metaOf(n.id).archiveTier === "half")
    .map((g) => ({
      id: g.id,
      label: String(g.label || ""),
      count: nodes.filter((n) => n.id !== g.id && metaOf(n.id).foldedGroupId === g.id).length,
    }));
  const alerts = analyzeCanvas(data.canvas, {}, meta).snapshot.alerts.map((a) => a.code);
  return {
    canvasPath,
    mtimeMs: data.mtimeMs,
    permissionMode: meta.permissionMode,
    anchors,
    frontier,
    blockedCount,
    spine,
    drawers,
    pendingProposals: meta.proposals.length,
    budget: { ...HARD_BUDGET },
    alerts,
  };
}

server.registerTool(
  "canvas_state",
  {
    title: "读画布状态摘要",
    description: [
      "只读返回一张画布的编排状态：问题锚点、当前待定前沿卡、受阻数、主干卡、半折抽屉、待审提案数、本轮剩余预算与侦探告警。",
      "调用它比读全量节点便宜，先用它决定下一步，再动 apply_layout_ops。",
      "预算由服务端强制：单轮最多 5 张新卡、结论卡最多 2 张、单卡正文最多 120 字；本工具不写盘、不写日志。",
    ].join(""),
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
    },
    annotations: { readOnlyHint: true },
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const state = buildCanvasState(relOf(target), data);
      const lines = [
        `画布 ${state.canvasPath}｜权限 ${state.permissionMode}｜锚点 ${state.anchors.length} 张｜待定前沿 ${state.frontier.length} 张｜受阻 ${state.blockedCount} 张`,
        `主干 ${state.spine.length} 张｜抽屉 ${state.drawers.length} 个｜待审提案 ${state.pendingProposals} 条`,
        `预算：单轮 ≤${state.budget.maxCards} 张卡 · ≤${state.budget.maxConclusions} 张结论 · 单卡 ≤${state.budget.maxCharsPerCard} 字`,
        state.alerts.length ? `告警：${state.alerts.join("、")}` : "告警：未触发",
      ];
      return { content: [textBlock(lines.join("\n"))], structuredContent: state };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

/** 预算闸门：超一条就整批拒绝，绝不写半张。 */
function assertWithinBudget(ops) {
  let cards = 0;
  let conclusions = 0;
  let longest = 0;
  let longestNote = "";
  ops.forEach((op, index) => {
    const kind = String(op && op.op ? op.op : "");
    if (kind === "addCard" || kind === "addConclusion") {
      cards += 1;
      const role = ROLES.includes(op.role) ? op.role : "card";
      if (kind === "addConclusion" || role === "spine" || role === "card") conclusions += 1;
    }
    if (kind === "addCard" || kind === "addConclusion" || kind === "updateCard" || kind === "proposeEdit") {
      const len = charLen(op.text);
      if (len > longest) {
        longest = len;
        longestNote = `第 ${index + 1} 个 ${kind}`;
      }
    }
  });
  if (cards > HARD_BUDGET.maxCards) {
    throw new Error(`本轮要新增 ${cards} 张卡，超过单轮 ${HARD_BUDGET.maxCards} 张硬上限，整批拒绝：一张都没写。请拆成多轮，或先把草稿折进抽屉。`);
  }
  if (conclusions > HARD_BUDGET.maxConclusions) {
    throw new Error(`本轮要落 ${conclusions} 张结论卡（role 为 spine 或 card，或 addConclusion），超过单轮 ${HARD_BUDGET.maxConclusions} 张硬上限，整批拒绝：一张都没写。结论一次给太多，人会全部接受或全部拒绝。`);
  }
  if (longest > HARD_BUDGET.maxCharsPerCard) {
    throw new Error(`${longestNote} 正文 ${longest} 字，超过单卡 ${HARD_BUDGET.maxCharsPerCard} 字硬上限，整批拒绝：一张都没写。请先拆成两张卡，或把细节折进抽屉。`);
  }
}

function resolveGroupForFold(canvas, into) {
  const nodes = canvas.nodes || [];
  const key = typeof into === "string" ? into.trim() : "";
  if (!key) return null;
  const byId = nodes.find((n) => n.type === "group" && n.id === key);
  if (byId) return byId;
  const byLabel = nodes.find((n) => n.type === "group" && String(n.label || "").trim() === key);
  return byLabel || null;
}

/**
 * 分组框展开后的高度：按真正落在框内的子卡重算。
 * 折叠不动子卡坐标，所以框内没子卡时退回 420 这个干净高度，不做任何推断。
 */
function contentHeightOf(canvas, group) {
  const children = nodesInGroup(canvas, group.id);
  if (!children.length) return 420;
  let bottom = -Infinity;
  for (const child of children) bottom = Math.max(bottom, child.y + child.height);
  return Math.max(200, snap8(bottom - group.y + 20));
}

/** 把一批操作按类型数一遍，只用于成长日志与回复摘要。 */
function summarizeOps(ops) {
  const counts = new Map();
  for (const op of ops) {
    const kind = String(op && op.op ? op.op : "未知");
    counts.set(kind, (counts.get(kind) || 0) + 1);
  }
  return [...counts.entries()].map(([kind, n]) => `${kind}×${n}`).join("、");
}

function emptyDiff() {
  return {
    addedNodes: [],
    updatedNodes: [],
    addedEdges: [],
    folded: [],
    unfolded: [],
    locked: [],
    unlocked: [],
    rejectedNodes: [],
    decided: "",
    unlockedFrontier: [],
    proposals: [],
    acceptedProposals: [],
    rejectedProposals: [],
    skipped: [],
  };
}

/**
 * 在一份内存画布上按顺序跑完所有操作。
 * 任何一条硬性拒绝都直接抛错，由调用方在写盘之前整体放弃，绝不写半批。
 */
function applyOps(canvas, meta, ops, actor) {
  const diff = emptyDiff();
  const mode = meta.permissionMode;
  const robot = actor !== "human";
  const skip = (index, op, reason) => diff.skipped.push({ index: index + 1, op, reason });
  const sideFor = (op, sides) => (SIDES.includes(op.fromSide) ? op.fromSide : sides.fromSide);
  const targetSideFor = (op, sides) => (SIDES.includes(op.toSide) ? op.toSide : sides.toSide);

  ops.forEach((rawOp, index) => {
    const op = rawOp && typeof rawOp === "object" ? rawOp : {};
    const kind = String(op.op || "");
    const at = `第 ${index + 1} 个操作`;

    switch (kind) {
      case "addCard":
      case "addConclusion": {
        if (robot && mode === "step_intercept" && op.allow !== true) {
          skip(index, kind, "逐步拦截模式：机器人新增卡要先经人确认，本张未落");
          return;
        }
        const text = String(op.text ?? "").trim();
        if (!text) throw new Error(`${at}（${kind}）缺少 text`);
        if (op.id && getNode(canvas, String(op.id))) {
          throw new Error(`${at}（${kind}）给的 id 与现有节点重复：${op.id}`);
        }
        const width = Number(op.width) > 0 ? Number(op.width) : 360;
        const height = Number(op.height) > 0 ? Number(op.height) : 200;
        let x;
        let y;
        if (typeof op.x === "number" && typeof op.y === "number") {
          x = snap8(op.x);
          y = snap8(op.y);
        } else {
          const slot = placeRelativeSlot(canvas, {
            anchorId: typeof op.anchorId === "string" ? op.anchorId : "",
            direction: op.direction,
            width,
            height,
          });
          x = slot.x;
          y = slot.y;
        }
        const node = createTextNode({
          id: op.id ? String(op.id) : undefined,
          x, y, width, height, text, color: op.color,
        });
        canvas.nodes.push(node);
        const entry = {
          role: ROLES.includes(op.role) ? op.role : (kind === "addConclusion" ? "spine" : "card"),
          archiveTier: ARCHIVE_TIERS.includes(op.archiveTier) ? op.archiveTier : "open",
          origin: { kind: actor, ref: String(op.originRef || "apply_layout_ops") },
        };
        if (FRONTIER_STATUSES.includes(op.frontierStatus)) entry.frontierStatus = op.frontierStatus;
        if (typeof op.frontierId === "string" && op.frontierId) entry.frontierId = op.frontierId;
        if (Array.isArray(op.dependsOn)) {
          entry.dependsOn = op.dependsOn.filter((id) => typeof id === "string" && id);
        }
        if (typeof op.recommended === "boolean") entry.recommended = op.recommended;
        if (typeof op.cost === "string" && op.cost.trim()) entry.cost = op.cost.replace(/\s+/g, " ").trim().slice(0, 120);
        if (typeof op.locked === "boolean") entry.locked = op.locked;
        meta.nodesMeta[node.id] = entry;
        diff.addedNodes.push(node.id);
        return;
      }

      case "addGroup": {
        if (robot && mode === "step_intercept" && op.allow !== true) {
          skip(index, kind, "逐步拦截模式：机器人新建分组要先经人确认，本组未落");
          return;
        }
        if (op.id && getNode(canvas, String(op.id))) {
          throw new Error(`${at}（addGroup）给的 id 与现有节点重复：${op.id}`);
        }
        const width = Number(op.width) > 0 ? Number(op.width) : 520;
        const height = Number(op.height) > 0 ? Number(op.height) : 420;
        let x;
        let y;
        if (typeof op.x === "number" && typeof op.y === "number") {
          x = snap8(op.x);
          y = snap8(op.y);
        } else {
          const slot = placeRelativeSlot(canvas, {
            anchorId: typeof op.anchorId === "string" ? op.anchorId : "",
            direction: op.direction || "drawer",
            width,
            height,
          });
          x = slot.x;
          y = slot.y;
        }
        const group = createGroupNode({
          id: op.id ? String(op.id) : undefined,
          x, y, width, height,
          label: String(op.label || "过程草稿"),
          color: op.color,
        });
        canvas.nodes.push(group);
        meta.nodesMeta[group.id] = {
          archiveTier: ARCHIVE_TIERS.includes(op.archiveTier) ? op.archiveTier : "open",
          origin: { kind: actor, ref: String(op.originRef || "apply_layout_ops") },
        };
        diff.addedNodes.push(group.id);
        return;
      }

      case "connect": {
        if (robot && mode === "step_intercept" && op.allow !== true) {
          skip(index, kind, "逐步拦截模式：机器人连线要先经人确认，本线未落");
          return;
        }
        const from = getNode(canvas, String(op.fromNode || ""));
        const to = getNode(canvas, String(op.toNode || ""));
        if (!from || !to) {
          throw new Error(`${at}（connect）端点不存在：${op.fromNode || "空"} → ${op.toNode || "空"}`);
        }
        const semantic = EDGE_SEMANTICS.includes(op.semantic) ? op.semantic : "pending";
        const strength = EDGE_STRENGTHS.includes(op.strength) ? op.strength : SEMANTIC_STRENGTH[semantic];
        if (op.id && (canvas.edges || []).some((e) => e.id === String(op.id))) {
          throw new Error(`${at}（connect）给的 id 与现有连线重复：${op.id}`);
        }
        const sides = autoSides(from, to);
        const edge = createEdge({
          id: op.id ? String(op.id) : undefined,
          fromNode: from.id,
          toNode: to.id,
          fromSide: sideFor(op, sides),
          toSide: targetSideFor(op, sides),
          fromEnd: op.fromEnd,
          toEnd: op.toEnd || "arrow",
          color: op.color,
          label: typeof op.label === "string" && op.label ? op.label : SEMANTIC_LABELS[semantic],
        });
        if (!edge) throw new Error(`${at}（connect）连线结构不合法`);
        canvas.edges.push(edge);
        meta.edgesMeta[edge.id] = {
          route: strength === "solid" ? "ortho" : "curve",
          semantic,
          strength,
        };
        diff.addedEdges.push(edge.id);
        return;
      }

      case "fold": {
        const ids = (Array.isArray(op.nodeIds) ? op.nodeIds : []).filter((id) => typeof id === "string" && id);
        if (!ids.length) throw new Error(`${at}（fold）缺少 nodeIds`);
        const group = resolveGroupForFold(canvas, op.into);
        if (!group) {
          throw new Error(`${at}（fold）找不到折叠容器：${op.into || "未指定"}。先用 addGroup 建抽屉，再用 into 指向它的 id 或标题。`);
        }
        for (const id of ids) {
          const node = getNode(canvas, id);
          if (!node) throw new Error(`${at}（fold）找不到节点：${id}`);
          if (id === group.id) throw new Error(`${at}（fold）不能把分组折进它自己：${id}`);
          assertUnlocked(meta, id);
          meta.nodesMeta[id] = {
            ...(meta.nodesMeta[id] || {}),
            foldedGroupId: group.id,
            archiveTier: "half",
          };
          diff.folded.push(id);
        }
        // 抽屉高度收成 56，节点 id 与坐标一概不动：折的是视野，不是内容。
        group.height = FOLDED_DRAWER_HEIGHT;
        meta.nodesMeta[group.id] = { ...(meta.nodesMeta[group.id] || {}), archiveTier: "half" };
        return;
      }

      case "unfold": {
        const ids = (Array.isArray(op.nodeIds) ? op.nodeIds : []).filter((id) => typeof id === "string" && id);
        if (!ids.length) throw new Error(`${at}（unfold）缺少 nodeIds`);
        const touchedGroups = new Set();
        for (const id of ids) {
          const node = getNode(canvas, id);
          if (!node) throw new Error(`${at}（unfold）找不到节点：${id}`);
          assertUnlocked(meta, id);
          const entry = { ...(meta.nodesMeta[id] || {}) };
          if (entry.foldedGroupId) touchedGroups.add(entry.foldedGroupId);
          delete entry.foldedGroupId;
          entry.archiveTier = "open";
          meta.nodesMeta[id] = entry;
          diff.unfolded.push(id);
        }
        for (const gid of touchedGroups) {
          const group = getNode(canvas, gid);
          if (!group || group.type !== "group") continue;
          const stillFolded = (canvas.nodes || []).some(
            (n) => n.id !== gid && (meta.nodesMeta[n.id] || {}).foldedGroupId === gid,
          );
          if (stillFolded) continue;
          group.height = contentHeightOf(canvas, group);
          meta.nodesMeta[gid] = { ...(meta.nodesMeta[gid] || {}), archiveTier: "open" };
        }
        return;
      }

      case "lock":
      case "unlock": {
        const id = String(op.nodeId || "");
        if (!getNode(canvas, id)) throw new Error(`${at}（${kind}）找不到节点：${id || "空"}`);
        meta.nodesMeta[id] = { ...(meta.nodesMeta[id] || {}), locked: kind === "lock" };
        (kind === "lock" ? diff.locked : diff.unlocked).push(id);
        return;
      }

      case "setPermission": {
        if (!PERMISSION_MODES.includes(op.mode)) {
          throw new Error(`${at}（setPermission）mode 不合法：${op.mode}，只能是 ${PERMISSION_MODES.join(" / ")}`);
        }
        if (robot && op.mode === "open" && meta.permissionMode !== "open") {
          throw new Error(`${at}（setPermission）机器人不能自己把权限放开到 open，请由人在顶栏切换。`);
        }
        meta.permissionMode = op.mode;
        diff.permissionMode = op.mode;
        return;
      }

      case "decideFrontier": {
        const id = String(op.nodeId || "");
        const node = getNode(canvas, id);
        if (!node) throw new Error(`${at}（decideFrontier）找不到节点：${id || "空"}`);
        if ((meta.nodesMeta[id] || {}).locked === true) {
          throw new Error(`${at}（decideFrontier）节点 ${id} 已经锁定，不能再拍板。`);
        }
        const entry = {
          ...(meta.nodesMeta[id] || {}),
          frontierStatus: "locked",
          locked: true,
        };
        if (typeof op.frontierId === "string" && op.frontierId) entry.frontierId = op.frontierId;
        meta.nodesMeta[id] = entry;
        diff.locked.push(id);
        diff.decided = id;
        // 拍板后，前置全部已定的受阻卡自动升为当前前沿。
        for (const other of canvas.nodes || []) {
          if (other.id === id) continue;
          const otherMeta = meta.nodesMeta[other.id];
          if (!otherMeta || otherMeta.frontierStatus !== "blocked") continue;
          const deps = Array.isArray(otherMeta.dependsOn) ? otherMeta.dependsOn : [];
          // 没有前置的「受阻」卡数据本身矛盾，不去猜它该不该放开。
          const ready = deps.length > 0 && deps.every((dep) => (meta.nodesMeta[dep] || {}).frontierStatus === "locked");
          if (!ready) continue;
          otherMeta.frontierStatus = "frontier";
          diff.unlockedFrontier.push(other.id);
        }
        return;
      }

      case "rejectBranch": {
        const id = String(op.nodeId || "");
        if (!getNode(canvas, id)) throw new Error(`${at}（rejectBranch）找不到节点：${id || "空"}`);
        assertUnlocked(meta, id);
        const entry = { ...(meta.nodesMeta[id] || {}), frontierStatus: "rejected" };
        if (op.into) {
          const group = resolveGroupForFold(canvas, op.into);
          if (!group) throw new Error(`${at}（rejectBranch）找不到废案分组：${op.into}`);
          entry.foldedGroupId = group.id;
          entry.archiveTier = "half";
          group.height = FOLDED_DRAWER_HEIGHT;
          meta.nodesMeta[group.id] = { ...(meta.nodesMeta[group.id] || {}), archiveTier: "half" };
          diff.folded.push(id);
        }
        meta.nodesMeta[id] = entry;
        diff.rejectedNodes.push(id);
        return;
      }

      case "proposeEdit": {
        const id = String(op.nodeId || "");
        const node = getNode(canvas, id);
        if (!node) throw new Error(`${at}（proposeEdit）找不到节点：${id || "空"}`);
        assertUnlocked(meta, id);
        const after = String(op.text ?? "").trim();
        if (!after) throw new Error(`${at}（proposeEdit）缺少 text`);
        meta.proposals.push({
          id: newId(),
          targetNodeId: id,
          kind: typeof op.kind === "string" && op.kind ? op.kind : "rewrite",
          summary: String(op.summary || `改写「${firstLineOf(node)}」`),
          beforeText: String(node.text ?? node.label ?? ""),
          afterText: after,
          createdAt: new Date().toISOString(),
          origin: { kind: actor, ref: String(op.originRef || "apply_layout_ops") },
        });
        diff.proposals.push(meta.proposals[meta.proposals.length - 1].id);
        return;
      }

      case "updateCard": {
        const id = String(op.nodeId || "");
        const node = getNode(canvas, id);
        if (!node) throw new Error(`${at}（updateCard）找不到节点：${id || "空"}`);
        assertUnlocked(meta, id);
        const text = String(op.text ?? "").trim();
        if (!text) throw new Error(`${at}（updateCard）缺少 text`);
        if (robot && mode === "step_intercept" && op.allow !== true) {
          skip(index, kind, "逐步拦截模式：机器人改写旧卡要先经人确认，原文未动");
          return;
        }
        if (robot && mode === "smart_guard") {
          // 智能保护：改旧卡不直接覆盖，先出描图纸等人工点「印入」。
          meta.proposals.push({
            id: newId(),
            targetNodeId: id,
            kind: "rewrite",
            summary: `改写「${firstLineOf(node)}」`,
            beforeText: String(node.text ?? node.label ?? ""),
            afterText: text,
            createdAt: new Date().toISOString(),
            origin: { kind: actor, ref: String(op.originRef || "apply_layout_ops") },
          });
          diff.proposals.push(meta.proposals[meta.proposals.length - 1].id);
          return;
        }
        if (node.type === "text") node.text = text;
        else if (node.type === "group") node.label = text;
        else throw new Error(`${at}（updateCard）这张节点不是文本卡，改不了正文：${node.type}`);
        diff.updatedNodes.push(id);
        return;
      }

      case "resolveProposal": {
        const pid = String(op.proposalId || "");
        const idx = meta.proposals.findIndex((p) => p.id === pid);
        if (idx < 0) throw new Error(`${at}（resolveProposal）找不到待审提案：${pid || "空"}`);
        const decision = op.decision === "accept" ? "accept" : "reject";
        if (decision === "accept" && robot && mode === "step_intercept") {
          throw new Error(`${at}（resolveProposal）逐步拦截模式下提案只能由人点「印入」，机器人不能自己批。`);
        }
        const proposal = meta.proposals[idx];
        if (decision === "reject") {
          meta.proposals.splice(idx, 1);
          diff.rejectedProposals.push(pid);
          return;
        }
        const node = getNode(canvas, proposal.targetNodeId);
        if (!node) {
          meta.proposals.splice(idx, 1);
          skip(index, kind, "目标节点已不存在，提案被清掉");
          return;
        }
        assertUnlocked(meta, node.id);
        if (node.type === "text") node.text = proposal.afterText;
        else if (node.type === "group") node.label = proposal.afterText;
        else {
          meta.proposals.splice(idx, 1);
          skip(index, kind, "目标节点不是文本卡，提案未套用");
          return;
        }
        meta.proposals.splice(idx, 1);
        diff.acceptedProposals.push(pid);
        diff.updatedNodes.push(node.id);
        return;
      }

      default:
        throw new Error(`${at}类型不认识：${kind || "空"}。支持 addCard / addConclusion / addGroup / connect / fold / unfold / lock / unlock / setPermission / decideFrontier / rejectBranch / proposeEdit / updateCard / resolveProposal。`);
    }
  });

  return diff;
}

server.registerTool(
  "apply_layout_ops",
  {
    title: "原子提交编排操作",
    description: [
      "一次提交一组语义操作：服务端一次校验、一次写盘、返回 diff 与最新 mtime。任何一条不合法就整批拒绝，绝不写半批。",
      "硬规矩（服务端强制，不靠提示词）：① 单轮最多新增 5 张卡，其中结论卡（role 为 spine 或 card，或 addConclusion）最多 2 张；② 任意单卡正文最多 120 字；③ 已锁定（locked: true）的节点一律物理拒写，删也不行；④ 写盘前校验 expectedMtimeMs，冲突直接拒，另存不覆盖。",
      "支持操作：addCard（可用 anchorId + direction 自动算相对槽位，也可给 x/y）、addConclusion、addGroup、connect（带 semantic 与 strength，自动同步官方 label）、fold / unfold（只改 foldedGroupId 与 archiveTier，绝不删除节点 id）、lock / unlock、setPermission、decideFrontier（拍板后自动解锁前置已满足的受阻卡）、rejectBranch、proposeEdit、updateCard、resolveProposal。",
      "权限语义：smart_guard 下机器人改写未锁旧卡只写进 proposals 等待人点「印入」；step_intercept 下机器人新增与改写一律先拦（可在单个操作里加 allow: true 明确放行）。人类操作请传 actor: \"human\"，可绕过配额但仍不能碰锁卡。",
      "dryRun: true 时只试算不落盘：预算、权限、锁卡、mtime 全部照常校验，返回同一份 diff 供先看后提交，磁盘与成长日志一律不动。",
    ].join(""),
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
      expectedMtimeMs: z.number().optional().describe("上次读到的磁盘 mtime；与真实值不符则整批拒绝，防止覆盖别人刚改的内容"),
      actor: z.enum(["human", "ai"]).optional().describe("谁在写，默认 ai；ai 受硬预算与权限约束"),
      dryRun: z.boolean().optional().describe("只试算不落盘，默认 false；试算同样会拦预算、锁卡与 mtime 冲突"),
      ops: z.array(z.record(z.any())).describe("操作数组，按顺序执行"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const stat = await statSafe(target);
      const currentMtime = stat ? stat.mtimeMs : 0;
      const expected = args && args.expectedMtimeMs;
      if (typeof expected === "number" && Number.isFinite(expected)) {
        if (!stat) throw new Error(`画布还不存在，无法用 expectedMtimeMs 校验：${relOf(target)}`);
        if (Math.abs(currentMtime - expected) > 2) {
          throw new Error(`画布已被外部改动（磁盘 mtime ${currentMtime}，你提交的 expectedMtimeMs ${expected}），整批拒绝，一个字都没写。请重新调 canvas_state 取最新时间戳。`);
        }
      }
      const data = await readCanvas(target);
      const actor = args && args.actor === "human" ? "human" : "ai";
      const ops = Array.isArray(args && args.ops) ? args.ops : [];
      if (!ops.length) throw new Error("ops 为空：至少要给一个操作");
      if (actor !== "human") assertWithinBudget(ops);

      const diff = applyOps(data.canvas, data.meta, ops, actor);
      const alerts = analyzeCanvas(data.canvas, {}, data.meta).snapshot.alerts.map((a) => a.code);

      if (args && args.dryRun === true) {
        return {
          content: [textBlock(`试算完成（未写盘）：新增 ${diff.addedNodes.length} 个节点 · 改 ${diff.updatedNodes.length} 个 · 折起 ${diff.folded.length} 个 · 新提案 ${diff.proposals.length} 条。确认无误后再以 dryRun: false 提交。`)],
          structuredContent: {
            dryRun: true,
            saved: false,
            conflict: false,
            canvasPath: relOf(target),
            mtimeMs: data.mtimeMs,
            permissionMode: data.meta.permissionMode,
            diff,
            budget: { ...HARD_BUDGET },
            alerts,
          },
        };
      }

      const changedNodes = diff.addedNodes.length + diff.updatedNodes.length
        + diff.folded.length + diff.unfolded.length + diff.rejectedNodes.length;
      const notes = [];
      if (diff.skipped.length) notes.push(`${diff.skipped.length} 个操作被权限拦下`);
      if (diff.acceptedProposals.length) notes.push(`印入提案 ${diff.acceptedProposals.length} 条`);
      if (diff.rejectedProposals.length) notes.push(`掀开提案 ${diff.rejectedProposals.length} 条`);
      const result = await guardedWrite(target, data.canvas, data.meta, data.mtimeMs, {
        action: `批量编排：${summarizeOps(ops)}`,
        changedNodes,
        alerts,
        at: new Date().toISOString(),
        note: notes.join("；"),
      });
      const canvasPath = relOf(target);

      if (result.conflict) {
        await appendLog({ kind: "conflict", canvasPath, tool: "apply_layout_ops", conflictPath: relOf(path.resolve(result.conflictPath)) });
        return {
          content: [textBlock(`写盘瞬间发现画布被外部改动，已另存到 ${relOf(path.resolve(result.conflictPath))}，原文件未动。请重新读状态再提交。`)],
          structuredContent: {
            saved: false,
            conflict: true,
            canvasPath,
            conflictPath: relOf(path.resolve(result.conflictPath)),
            latestMtimeMs: result.latestMtimeMs,
            diff,
          },
        };
      }

      const summary = makeSummary(result.canvas);
      await appendLog({
        kind: "apply_layout_ops",
        canvasPath,
        actor,
        ops: ops.length,
        added: diff.addedNodes.length,
        updated: diff.updatedNodes.length,
        folded: diff.folded.length,
        proposals: diff.proposals.length,
        alerts,
      });
      const lines = [
        `已写入 ${canvasPath}：新增 ${diff.addedNodes.length} 个节点 · 改 ${diff.updatedNodes.length} 个 · 折起 ${diff.folded.length} 个 · 展开 ${diff.unfolded.length} 个 · 新连线 ${diff.addedEdges.length} 条`,
        `权限 ${result.meta.permissionMode}｜待审提案 ${result.meta.proposals.length} 条｜mtime ${result.mtimeMs}`,
        diff.unlockedFrontier.length ? `拍板后自动升为前沿：${diff.unlockedFrontier.join("、")}` : "",
        diff.skipped.length ? `被拦下 ${diff.skipped.length} 个操作：${diff.skipped.map((s) => `第 ${s.index} 个（${s.reason}）`).join("；")}` : "",
        `三文件：${result.files.canvas} · ${result.files.meta} · ${result.files.log}`,
      ].filter(Boolean);
      return {
        content: [textBlock(lines.join("\n"))],
        structuredContent: {
          saved: true,
          conflict: false,
          canvasPath,
          mtimeMs: result.mtimeMs,
          permissionMode: result.meta.permissionMode,
          nodeCount: summary.nodeCount,
          edgeCount: summary.edgeCount,
          files: result.files,
          diff,
          budget: { ...HARD_BUDGET },
          pendingProposals: result.meta.proposals.length,
          alerts,
        },
      };
    } catch (err) {
      return fail(err.message || String(err));
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[canvas-mvp] 已启动｜根目录 ${VAULT_ROOT}｜日志 ${LOG_PATH}`);

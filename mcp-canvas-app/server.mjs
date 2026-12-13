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
} from "./src/core/canvas-store.js";
import { buildSixZoneTemplate } from "./src/core/layout.js";
import { analyzeCanvas } from "./src/core/detective.js";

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

async function writeCanvas(target, canvas, meta) {
  const clean = cleanStandardCanvas(canvas);
  const cleanMeta = reconcileMeta(clean, meta);
  await writeFileAtomic(target, `${JSON.stringify(clean, null, 2)}\n`);
  await writeFileAtomic(`${target}.meta.json`, `${JSON.stringify(cleanMeta, null, 2)}\n`);
  const stat = await fs.stat(target);
  return { mtimeMs: stat.mtimeMs, canvas: clean, meta: cleanMeta };
}

/** 时间戳守卫：外部改过就另存 .conflict.canvas，绝不覆盖原文件。 */
async function guardedWrite(target, canvas, meta, expectedMtimeMs) {
  const stat = await statSafe(target);
  const current = stat ? stat.mtimeMs : 0;
  if (typeof expectedMtimeMs === "number" && Number.isFinite(expectedMtimeMs)
    && Math.abs(current - expectedMtimeMs) > 2) {
    const conflictPath = `${target.replace(/\.canvas$/i, "")}.conflict.canvas`;
    const written = await writeCanvas(conflictPath, canvas, meta);
    return { saved: false, conflict: true, conflictPath, latestMtimeMs: current, ...written };
  }
  const written = await writeCanvas(target, canvas, meta);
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

function detectiveOf(canvas) {
  const result = analyzeCanvas(canvas, {});
  return { ...result.snapshot, questions: result.questions };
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
    description: "在右侧辅助栏打开工作区里的 .canvas 教学工作画布，返回画布摘要与侦探快照。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，可相对工作区根目录；省略则打开默认实战测试画布"),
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
      const detective = detectiveOf(data.canvas);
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
      await appendLog({
        kind: "open",
        canvasPath,
        nodeCount: summary.nodeCount,
        edgeCount: summary.edgeCount,
        alerts: detective.alerts.map((a) => a.code),
      });
      return {
        content: [textBlock(summaryLine(canvasPath, data, detective))],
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
    description: "按 ID 增改删画布节点并同步扩展元数据；写盘前校验修改时间戳，冲突时另存不覆盖。",
    inputSchema: {
      canvasPath: z.string().optional().describe("画布路径，省略则用默认画布"),
      upsertNodes: z.array(z.record(z.any())).optional().describe("要新增或更新的节点数组，字段同 JSON Canvas 1.0"),
      deleteNodeIds: z.array(z.string()).optional().describe("要删除的节点 ID"),
      nodesMetaPatch: z.record(z.any()).optional().describe("按节点 ID 合并的扩展元数据，如 role"),
      expectedMtimeMs: z.number().optional().describe("前端读到的文件时间戳，用于防覆盖"),
    },
    _meta: APP_META,
  },
  async (args) => {
    try {
      const target = resolveCanvasPath(args && args.canvasPath);
      const data = await readCanvas(target);
      const touched = [];
      for (const raw of (args && args.upsertNodes) || []) {
        const node = upsertNode(data.canvas, raw);
        const entry = { ...(data.meta.nodesMeta[node.id] || {}) };
        if (raw && ["card", "frameless-title", "frameless-media"].includes(raw.role)) entry.role = raw.role;
        if (raw && raw.isFocus === true) entry.isFocus = true;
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
      const result = await guardedWrite(target, data.canvas, data.meta, expected);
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
      const result = await guardedWrite(target, data.canvas, data.meta, expected);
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
          detective: detectiveOf(result.canvas),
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
    description: "往画布铺开 G0 导航条与区 1~区 5 标准解题骨架，可选在旁边追加或清空后重铺。",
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

      const result = await guardedWrite(target, canvas, meta, data.mtimeMs);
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
      const detective = detectiveOf(result.canvas);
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
      const result = analyzeCanvas(data.canvas, {});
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
          detective: detectiveOf(data.canvas),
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
    description: "按时间戳守卫写盘：外部改过就生成 .conflict.canvas，绝不覆盖原文件。",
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
      const result = await guardedWrite(target, args.canvas, args.meta || createEmptyMeta(), args.expectedMtimeMs);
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
      const detective = detectiveOf(result.canvas);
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
          detective: detectiveOf(data.canvas),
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

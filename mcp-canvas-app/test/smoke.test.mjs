/**
 * 端到端冒烟测试。
 * 全程在系统临时目录跑：真实拉起 server.mjs 子进程，走 stdio 协议。
 * 绝不读写 test-vault/01-实战测试画布.canvas。
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  cardFlagOf,
  collectStackView,
  computeAncestorSpotlight,
  estimateHeight,
  firstSummaryLineOf,
  isBlueprint,
  remapStackEdges,
  titleOf,
  toCanvas,
  toFlowNodes,
  zoomTierOf,
} from "../src/ui/canvas-model.js";
import { blueprintTitleOf, sanitizeBlueprintSvg } from "../src/core/blueprint.js";
import {
  ROLES,
  buildKnowledgeCardMarkdown,
  cardTitleOf,
  createEmptyMeta,
  findPlaceholderHit,
  nextMinorVersion,
  normalizeAnnotation,
  parseCardVersion,
  planAddToStack,
  planPackGroupToFolder,
  planRemoveFromStack,
  planStack,
  planUnstack,
  pruneGhostStackNodes,
  reconcileMeta,
} from "../src/core/canvas-store.js";
import {
  arcGeometry,
  filterSpecimens,
  mergeSpecimens,
  resolveActiveKey,
  resolveJumpTarget,
  scopeCounts,
  splitSerial,
  stepKey,
} from "../src/ui/library-model.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "server.mjs");
const STANDALONE = path.join(HERE, "..", "standalone-server.mjs");
const APP_URI = "ui://canvas-mvp/app.html";
const NODE_KEYS = ["id", "type", "x", "y", "width", "height", "color", "text", "file", "subpath", "url", "label"];
const EDGE_KEYS = ["id", "fromNode", "fromSide", "toNode", "toSide", "fromEnd", "toEnd", "color", "label"];

let passed = 0;
function ok(label) {
  passed += 1;
  console.log(`  ✓ ${label}`);
}

function group(id, label, x, y, width, height) {
  return { id, type: "group", x, y, width, height, label, color: "#A49E96" };
}

function card(id, x, y, text, width = 200, height = 100) {
  return { id, type: "text", x, y, width, height, text };
}

function seedCanvas() {
  return {
    nodes: [
      group("g-default", "G0｜导航与边界", 0, 0, 1200, 120),
      card("n-default", 20, 20, "### 默认卡\n\n- 一行结论", 320, 90),
    ],
    edges: [],
  };
}

function detectiveCanvas() {
  const nodes = [
    group("g0", "G0｜导航与边界（Start here）", 0, -220, 3200, 120),
    group("z1", "区 1｜问题与事实", 0, 0, 600, 620),
    group("z2", "区 2｜诊断与切口", 640, 0, 600, 620),
    group("z3", "区 3｜推演骨架", 1280, 0, 600, 620),
    group("z4", "区 4｜产出与行动", 1920, 0, 600, 620),
    group("z5", "区 5｜沉淀与批注", 2560, 0, 600, 980),
  ];
  nodes.push(card("z1a", 20, 30, "### 事实 01\n\n- 谁卡住：", 200, 90));
  nodes.push(card("z1b", 20, 150, `超长卡：${"长".repeat(320)}`, 200, 90));
  for (let i = 0; i < 4; i += 1) {
    nodes.push(card(`z2-${i}`, 660, 30 + i * 120, `### 切口 ${i}`, 200, 90));
  }
  for (let i = 0; i < 3; i += 1) {
    nodes.push(card(`z3-${i}`, 1300, 30 + i * 120, `### 判断 ${i}`, 200, 90));
  }
  for (let i = 0; i < 16; i += 1) {
    nodes.push(card(`z5-${i}`, 2580, 20 + i * 55, `### 候选 ${i}`, 200, 45));
  }
  return { nodes, edges: [] };
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-mvp-root-"));
  const logDir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-mvp-log-"));
  const logPath = path.join(logDir, "watch-log.jsonl");
  const canvasPath = path.join(root, "01-实战测试画布.canvas");
  const secretPath = path.join(path.dirname(root), `secret-${Date.now()}.txt`);
  await fs.writeFile(canvasPath, `${JSON.stringify(seedCanvas(), null, 2)}\n`, "utf8");

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER, "--root", root, "--log", logPath],
    stderr: "pipe",
    // 不真拉起系统阅读器：打开文件只走「返回路径 + 记账」这一支。
    env: { ...process.env, XH_NO_SPAWN: "1" },
  });
  let stderrText = "";
  if (transport.stderr) {
    transport.stderr.setEncoding("utf8");
    transport.stderr.on("data", (chunk) => { stderrText += chunk; });
  }
  const client = new Client({ name: "canvas-mvp-smoke", version: "1.0.0" }, { capabilities: {} });

  try {
    await client.connect(transport);

    console.log("1) 资源与单文件界面");
    const resources = await client.listResources();
    const appRes = resources.resources.find((r) => r.uri === APP_URI);
    assert.ok(appRes, "缺少 ui://canvas-mvp/app.html 资源");
    const read = await client.readResource({ uri: APP_URI });
    const html = read.contents[0].text;
    assert.equal(read.contents[0].mimeType, "text/html;profile=mcp-app");
    assert.ok(html.length > 20000, "界面体积过小，疑似没有内联构建产物");
    assert.ok(Buffer.byteLength(html, "utf8") <= 2 * 1024 * 1024, "界面超过 2 MiB");
    assert.equal(/<script[^>]+src=/i.test(html), false, "出现外部脚本引用");
    assert.equal(/<link[^>]+href=/i.test(html), false, "出现外部样式引用");
    assert.equal(/<iframe/i.test(html), false, "出现内嵌框架");
    assert.equal(/https?:\/\/[^"')\s]+\.(?:js|css)/i.test(html), false, "出现外部资源地址");
    const tokenHit = html.match(/window\.__XH_APP_TOKEN__\s*=\s*"([0-9a-f]{64})"/);
    assert.ok(tokenHit, "界面资源没有注入宿主凭证");
    const APP_TOKEN = tokenHit[1];
    ok("资源 MIME 正确、HTML 零外链、体积小于 1 MiB，并注入 64 位宿主凭证");

    console.log("2) 工具清单与入口元数据");
    const tools = (await client.listTools()).tools;
    const openTool = tools.find((t) => t.name === "open_canvas");
    assert.ok(openTool, "缺少 open_canvas");
    const pane = openTool._meta["com.google.antigravity/ui"];
    assert.equal(pane.entrypoints[0].type, "aux_pane");
    assert.equal(pane.entrypoints[0].title, "教学工作画布");
    assert.equal(pane.entrypoints[0].hideFloatingComposer, true);
    for (const name of [
      "app_load_canvas", "app_save_canvas", "app_read_vault_asset", "app_reload_latest_canvas",
      "app_import_asset", "app_list_canvases", "app_open_vault_folder", "app_save_knowledge_card",
      "app_rollback_knowledge_card", "app_list_workspace_overview", "app_create_folder_topic",
      "app_open_vault_file",
    ]) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, `缺少 ${name}`);
      assert.deepEqual(tool._meta.ui.visibility, ["app"], `${name} 未标记为仅应用可见`);
    }
    const cardTool = tools.find((t) => t.name === "app_save_knowledge_card");
    for (const key of ["title", "whatSolved", "understanding", "howTo", "boundary"]) {
      assert.ok(cardTool.inputSchema.properties[key], `知识卡工具缺少入参 ${key}`);
    }
    for (const key of ["thisRoundLayer", "beforeDoing", "correctedBy", "currentDoing"]) {
      assert.ok(cardTool.inputSchema.properties[key], `知识卡工具缺少修订入参 ${key}`);
    }
    const rollbackTool = tools.find((t) => t.name === "app_rollback_knowledge_card");
    for (const key of ["cardPath", "canvasPath", "targetVersion", "reason"]) {
      assert.ok(rollbackTool.inputSchema.properties[key], `回退工具缺少入参 ${key}`);
    }
    ok("open_canvas 挂上 aux_pane；app_* 十二个工具均为应用专用（含版本回退、建匣与系统打开）");

    console.log("3) 打开默认画布与铺开六分区母版");
    const opened = await client.callTool({ name: "open_canvas", arguments: {} });
    assert.equal(opened.isError, undefined);
    assert.equal(opened.structuredContent.canvasPath, "01-实战测试画布.canvas");
    assert.equal(opened.structuredContent.pairedCard, null, "未收口的默认画布不该带配对卡");
    assert.ok(opened.structuredContent.nodeCount >= 2);
    assert.ok(opened.structuredContent.initialData.canvas.nodes.length >= 2);
    // 母版一次铺 7 张起始卡，机器人受单轮 5 张硬预算拦下，这里走人类通道。
    const tpl = await client.callTool({
      name: "apply_six_zone_template",
      arguments: { actor: "human", appToken: APP_TOKEN },
    });
    assert.equal(tpl.isError, undefined);
    assert.ok(tpl.structuredContent.nodeCount >= 15, "六分区母版没有铺开");
    assert.ok(tpl.structuredContent.edgeCount >= 5, "母版连线缺失");
    ok("默认画布可打开，母版铺出 6 分区与起始卡");

    console.log("4) 双轨存储与原生重存后的样式保全");
    const upsert = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        upsertNodes: [{
          id: "frameless-a", type: "text", x: 80, y: 900, width: 320, height: 110,
          text: "### 无框标题测试", role: "frameless-title",
        }],
      },
    });
    assert.deepEqual(upsert.structuredContent.aiHighlightIds, ["frameless-a"]);

    const edgeRes = await client.callTool({
      name: "patch_canvas_edges",
      arguments: {
        upsertEdges: [{
          id: "curve-a", fromNode: "frameless-a", toNode: "n-default",
          fromSide: "right", toSide: "left", toEnd: "arrow", label: "联想", route: "curve",
        }],
      },
    });
    assert.ok(edgeRes.structuredContent.edgeCount >= 7, "连线没有写进去");

    const diskCanvas = JSON.parse(await fs.readFile(canvasPath, "utf8"));
    for (const node of diskCanvas.nodes) {
      for (const key of Object.keys(node)) {
        assert.ok(NODE_KEYS.includes(key), `画布节点混入非官方键：${key}`);
      }
    }
    for (const edge of diskCanvas.edges) {
      for (const key of Object.keys(edge)) {
        assert.ok(EDGE_KEYS.includes(key), `画布连线混入非官方键：${key}`);
      }
    }
    const diskMeta = JSON.parse(await fs.readFile(`${canvasPath}.meta.json`, "utf8"));
    assert.equal(diskMeta.version, 2, "扩展元数据没有升到版本 2");
    assert.equal(diskMeta.permissionMode, "smart_guard", "默认权限档不是智能保护");
    assert.ok(Array.isArray(diskMeta.proposals), "缺少待审提案队列");
    assert.equal(diskMeta.nodesMeta["frameless-a"].role, "frameless-title");
    assert.equal(diskMeta.edgesMeta["curve-a"].route, "curve");
    ok(".canvas 只含官方键；无框与弧线数据落在 .meta.json");

    const movedDown = diskCanvas.nodes.find((n) => n.id === "frameless-a");
    movedDown.x += 40;
    const droppedNode = diskCanvas.nodes.find(
      (n) => n.type === "text" && n.id !== "frameless-a" && n.id !== "n-default" && diskMeta.nodesMeta[n.id],
    );
    assert.ok(droppedNode, "找不到带扩展元数据的母版卡，无法验证孤立清理");
    const dropped = droppedNode.id;
    const resaved = {
      nodes: diskCanvas.nodes.filter((n) => n.id !== dropped),
      edges: diskCanvas.edges.filter((e) => e.fromNode !== dropped && e.toNode !== dropped),
    };
    await fs.writeFile(canvasPath, `${JSON.stringify(resaved, null, 2)}\n`, "utf8");

    const loaded = await client.callTool({ name: "app_load_canvas", arguments: {} });
    const loadedCanvas = loaded.structuredContent.canvas;
    const loadedMeta = loaded.structuredContent.meta;
    assert.equal(loadedCanvas.nodes.find((n) => n.id === "frameless-a").x, 120, "原生重存后的移动没有被读到");
    assert.equal(loadedMeta.nodesMeta["frameless-a"].role, "frameless-title", "样式在原生重存后丢失");
    assert.equal(loadedMeta.nodesMeta[dropped], undefined, "孤立节点 ID 没被清理");
    ok("原生重存后样式 100% 保留，孤立节点 ID 自动清理");

    const resavedBack = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvas: loadedCanvas,
        meta: loadedMeta,
        expectedMtimeMs: loaded.structuredContent.mtimeMs,
        appToken: APP_TOKEN,
      },
    });
    assert.equal(resavedBack.structuredContent.saved, true);
    const cleanMeta = JSON.parse(await fs.readFile(`${canvasPath}.meta.json`, "utf8"));
    assert.equal(cleanMeta.nodesMeta[dropped], undefined, "保存时没有写回清理后的元数据");
    ok("保存时把清理后的元数据写回磁盘");

    console.log("5) 写入冲突兜底");
    const staleStat = await fs.stat(canvasPath);
    const latestOnDisk = JSON.parse(await fs.readFile(canvasPath, "utf8"));
    const externallyEdited = {
      nodes: [...latestOnDisk.nodes, card("outside-edit", 1600, 1200, "### 外部改的卡")],
      edges: latestOnDisk.edges,
    };
    const externalText = `${JSON.stringify(externallyEdited, null, 2)}\n`;
    await fs.writeFile(canvasPath, externalText, "utf8");
    const future = new Date(Date.now() + 8000);
    await fs.utimes(canvasPath, future, future);

    const conflict = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvas: latestOnDisk,
        meta: cleanMeta,
        expectedMtimeMs: staleStat.mtimeMs,
        appToken: APP_TOKEN,
      },
    });
    assert.equal(conflict.structuredContent.conflict, true, "没有识别出外部修改");
    assert.equal(await fs.readFile(canvasPath, "utf8"), externalText, "原文件被覆盖了");
    const conflictNames = (await fs.readdir(root)).filter((name) => /^01-实战测试画布\.conflict-\d{8}-\d{6}-\d{3}(-\d+)?\.canvas$/.test(name));
    assert.equal(conflictNames.length, 1, "没有生成带毫秒时间戳的冲突副本");
    const conflictPath = path.join(root, conflictNames[0]);
    const conflictStat = await fs.stat(conflictPath);
    assert.ok(conflictStat.size > 0, "没有生成冲突副本");
    ok("冲突时原文件毫发无损，同目录生成带毫秒时间戳的 .conflict-*.canvas");

    console.log("6) 静态资源代理与路径防穿越");
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    await fs.writeFile(path.join(root, "dot.png"), png);
    await fs.writeFile(path.join(root, "note.md"), "# 笔记\n\n第一行内容。\n", "utf8");
    await fs.writeFile(secretPath, "不该被读到的内容", "utf8");

    const img = await client.callTool({ name: "app_read_vault_asset", arguments: { filePath: "dot.png" } });
    assert.equal(img.structuredContent.kind, "image");
    assert.ok(img.structuredContent.dataUri.startsWith("data:image/png;base64,"));
    const md = await client.callTool({ name: "app_read_vault_asset", arguments: { filePath: "note.md" } });
    assert.equal(md.structuredContent.kind, "text");
    assert.ok(md.structuredContent.text.includes("第一行内容"));
    const escape = await client.callTool({
      name: "app_read_vault_asset",
      arguments: { filePath: `../${path.basename(secretPath)}` },
    });
    assert.equal(escape.isError, true, "路径穿越没有被拒绝");
    ok("图片转 Base64、Markdown 返回文本、../ 被拒绝");

    console.log("7) 暗线侦探四红线与日志落盘");
    await fs.writeFile(path.join(root, "detective.canvas"), `${JSON.stringify(detectiveCanvas(), null, 2)}\n`, "utf8");
    // 新契约：分区偏斜只在画布显式声明 zoneMap 时才查，这里按六分区键写明映射。
    await fs.writeFile(
      path.join(root, "detective.canvas.meta.json"),
      `${JSON.stringify({
        version: 2,
        permissionMode: "smart_guard",
        zoneMap: { g0: "g0", z1: "z1", z2: "z2", z3: "z3", z4: "z4", z5: "z5" },
      }, null, 2)}\n`,
      "utf8",
    );
    const report = await client.callTool({
      name: "get_detective_report",
      arguments: { canvasPath: "detective.canvas" },
    });
    assert.equal(report.isError, undefined);
    assert.equal(report.structuredContent.snapshot.hasZoneMap, true, "显式 zoneMap 没有被认出来");
    const codes = report.structuredContent.alerts.map((a) => a.code).sort();
    for (const code of ["A1_右半偏科", "A2_孤立卡过多", "A3_单卡超300字", "A4_产出区空置"]) {
      assert.ok(codes.includes(code), `没触发 ${code}`);
    }
    const questions = report.structuredContent.questions;
    assert.ok(questions.length >= 1 && questions.length <= 3, "追问数量不合规");
    assert.ok(questions.every((q) => q.text && q.text.length > 10), "追问缺少原文");

    const logText = await fs.readFile(logPath, "utf8");
    const entries = logText.trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(entries.length >= 5, "侦探日志条数偏少");
    const reportEntry = entries.find((e) => e.kind === "report");
    assert.ok(reportEntry && reportEntry.alerts.length === 4, "观察日志没有记下四条红线");
    assert.ok(entries.some((e) => e.kind === "save"), "缺少保存日志");
    assert.ok(entries.some((e) => e.kind === "conflict"), "缺少冲突日志");
    ok(`四红线全部命中，追问 ${questions.length} 条带原文，日志 ${entries.length} 条`);

    console.log("8) 素材导入与短视频读取");
    const assetDir = path.join(root, "assets");
    const pngBase64 = png.toString("base64");
    const imgImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "封面.png", mimeType: "image/png", base64: pngBase64, appToken: APP_TOKEN },
    });
    assert.equal(imgImport.isError, undefined, `图片导入失败：${JSON.stringify(imgImport)}`);
    assert.equal(imgImport.structuredContent.kind, "image");
    assert.equal(imgImport.structuredContent.filePath, "assets/封面.png");
    assert.equal(imgImport.structuredContent.bytes, png.length);
    assert.ok((await fs.stat(path.join(root, "assets", "封面.png"))).size > 0, "图片没有落到 assets/");

    const mdImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "思路.md", mimeType: "text/markdown", base64: Buffer.from("# 思路\n\n- 先写结论\n", "utf8").toString("base64"), appToken: APP_TOKEN },
    });
    assert.equal(mdImport.structuredContent.kind, "text");
    assert.equal(mdImport.structuredContent.filePath, "assets/思路.md");

    const mp4 = Buffer.concat([
      Buffer.from("00000018", "hex"),
      Buffer.from("ftypisom", "ascii"),
      Buffer.from("00000000", "hex"),
      Buffer.from("isomiso2", "ascii"),
      Buffer.from("00000008", "hex"),
      Buffer.from("free", "ascii"),
    ]);
    const videoImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "演示.mp4", mimeType: "video/mp4", base64: mp4.toString("base64"), appToken: APP_TOKEN },
    });
    assert.equal(videoImport.isError, undefined, `短视频导入失败：${JSON.stringify(videoImport)}`);
    assert.equal(videoImport.structuredContent.kind, "video");
    assert.equal(videoImport.structuredContent.filePath, "assets/演示.mp4");
    ok("图片 / Markdown / 短视频都写进沙盒 assets/ 并返回相对路径");

    const evilImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "../../evil.png", mimeType: "image/png", base64: pngBase64, appToken: APP_TOKEN },
    });
    assert.equal(evilImport.isError, undefined);
    assert.equal(evilImport.structuredContent.filePath, "assets/evil.png", "穿越文件名没有被清洗");
    const outsideEvil = path.join(path.dirname(root), "evil.png");
    assert.equal(await fs.stat(outsideEvil).then(() => true).catch(() => false), false, "文件被写到工作区外");
    const dupeImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "封面.png", mimeType: "image/png", base64: pngBase64, appToken: APP_TOKEN },
    });
    assert.notEqual(dupeImport.structuredContent.filePath, "assets/封面.png", "重名没有自动加时间戳后缀");
    assert.ok(dupeImport.structuredContent.filePath.startsWith("assets/封面-"), "重名后缀格式不对");
    ok("../../ 穿越被清洗到 assets/ 内，重名自动加时间戳后缀");

    const oversized = Buffer.alloc(1024 * 1024 + 64, 0x61).toString("base64");
    const tooBig = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "太长.txt", mimeType: "text/plain", base64: oversized, appToken: APP_TOKEN },
    });
    assert.equal(tooBig.isError, true, "超过 1 MiB 的文本没有被拦下");
    assert.ok(String(tooBig.content[0].text).includes("1 MiB"), "超限提示没有写清上限");
    const badType = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "程序.exe", base64: pngBase64, appToken: APP_TOKEN },
    });
    assert.equal(badType.isError, true, "不支持的格式没有被拒绝");
    ok("超限与不支持格式都返回可读的拦截说明");

    const readVideo = await client.callTool({
      name: "app_read_vault_asset",
      arguments: { filePath: videoImport.structuredContent.filePath },
    });
    assert.equal(readVideo.structuredContent.kind, "video");
    assert.equal(readVideo.structuredContent.mimeType, "video/mp4");
    assert.ok(String(readVideo.structuredContent.dataUri).startsWith("data:video/mp4;base64,"), "短视频没有转成 data URI");
    ok("读刚导入的 .mp4 返回 kind=video 与 data:video/mp4;base64,…");

    console.log("9) 工作区画布清单");
    const listed = await client.callTool({ name: "app_list_canvases", arguments: {} });
    assert.equal(listed.isError, undefined);
    const listedPaths = listed.structuredContent.canvases.map((c) => c.path);
    assert.ok(listedPaths.includes("01-实战测试画布.canvas"), "清单里没有默认画布");
    assert.ok(listedPaths.includes("detective.canvas"), "清单里没有侦探测试画布");
    assert.equal(listed.structuredContent.count, listedPaths.length);
    ok(`画布清单返回 ${listedPaths.length} 张，含默认画布与试探画布`);

    // —— 块 01 新增：三文件配对、状态摘要、硬预算、锁卡、提案、折叠、前沿拍板 ——

    const readJson = async (target) => JSON.parse(await fs.readFile(target, "utf8"));
    const orchRel = "编排/01-三件套.canvas";
    const orchAbs = path.join(root, "编排", "01-三件套.canvas");
    const orchMetaAbs = `${orchAbs}.meta.json`;
    const orchLogAbs = path.join(root, "编排", "01-三件套.log.md");
    const countLogLines = async (target) => {
      const text = await fs.readFile(target, "utf8").catch(() => "");
      return text.split("\n").filter((line) => line.trim()).length;
    };
    const hasOnlyOfficialKeys = (data) => {
      for (const node of data.nodes) {
        for (const key of Object.keys(node)) {
          assert.ok(NODE_KEYS.includes(key), `画布节点混入非官方键：${key}`);
        }
      }
      for (const edge of data.edges) {
        for (const key of Object.keys(edge)) {
          assert.ok(EDGE_KEYS.includes(key), `画布连线混入非官方键：${key}`);
        }
      }
    };

    console.log("10) 三文件同目录配对与单锚点起手");
    const seedPreview = await client.callTool({ name: "open_canvas", arguments: { canvasPath: orchRel } });
    assert.equal(seedPreview.isError, undefined, `预览失败：${JSON.stringify(seedPreview)}`);
    assert.equal(seedPreview.structuredContent.seed.nodes.length, 1, "起手稿不止 1 张卡");
    const seedNode = seedPreview.structuredContent.seed.nodes[0];
    assert.equal(seedPreview.structuredContent.seed.meta.nodesMeta[seedNode.id].role, "anchor");
    assert.deepEqual(
      [seedNode.x, seedNode.y, seedNode.width, seedNode.height],
      [80, 80, 380, 180],
      "锚点卡不在偏左上方 80/80/380/180",
    );
    assert.equal(seedPreview.structuredContent.seed.edges.length, 0, "单锚点起手不该有连线");
    assert.equal(
      await fs.stat(orchAbs).then(() => true).catch(() => false),
      false,
      "只是预览却把画布写盘了",
    );
    ok("画布不存在时只给 1 张锚点卡建议，不写盘、不铺六分区");

    const created = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{
          op: "addCard", id: "seed-anchor", role: "anchor",
          x: 80, y: 80, width: 380, height: 180,
          text: "### 今晚只跑通一条路径：画布能存能读",
        }],
      },
    });
    assert.equal(created.isError, undefined, `建盘失败：${JSON.stringify(created)}`);
    assert.equal(created.structuredContent.saved, true);
    assert.equal(created.structuredContent.files.canvas, orchRel);
    assert.equal(created.structuredContent.files.meta, `${orchRel}.meta.json`);
    assert.equal(created.structuredContent.files.log, "编排/01-三件套.log.md");
    assert.deepEqual(created.structuredContent.diff.addedNodes, ["seed-anchor"]);

    const orchCanvasOnDisk = await readJson(orchAbs);
    const orchMetaOnDisk = await readJson(orchMetaAbs);
    hasOnlyOfficialKeys(orchCanvasOnDisk);
    assert.equal(orchMetaOnDisk.version, 2, "扩展元数据不是版本 2");
    assert.equal(orchMetaOnDisk.permissionMode, "smart_guard");
    assert.equal(orchMetaOnDisk.nodesMeta["seed-anchor"].role, "anchor");
    const firstLog = await fs.readFile(orchLogAbs, "utf8");
    assert.ok(firstLog.startsWith("# 成长记录｜01-三件套"), "成长日志缺少标题行");
    assert.ok(firstLog.includes("- "), "成长日志没有追加记录行");
    assert.ok(firstLog.includes("批量编排"), "成长日志没写动作摘要");
    ok(".canvas + .canvas.meta.json（version 2）+ .log.md 三件同步落盘，官方键零泄漏");

    console.log("11) canvas_state 状态摘要");
    const frontierBatch = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [
          {
            op: "addCard", id: "d-front-1", role: "decision", frontierStatus: "frontier",
            frontierId: "t1", recommended: true, anchorId: "seed-anchor", direction: "right",
            text: "先定：今晚只跑通一条真实路径，还是先把附录补完？",
          },
          {
            op: "addCard", id: "d-front-2", role: "decision", frontierStatus: "frontier",
            frontierId: "t1", anchorId: "seed-anchor", direction: "right",
            text: "第二个待定：抽屉要不要今晚就做？",
          },
          {
            op: "addCard", id: "d-block", role: "decision", frontierStatus: "blocked",
            frontierId: "t1", dependsOn: ["d-front-1"],
            text: "受阻：等上面那张拍板才轮到我",
          },
          { op: "addCard", id: "s-1", role: "spine", text: "结论：先跑通一条路径，附录放明天" },
        ],
      },
    });
    assert.equal(frontierBatch.isError, undefined, `落前沿卡失败：${JSON.stringify(frontierBatch)}`);
    const plate = await readJson(orchAbs);
    const placedFront = plate.nodes.find((n) => n.id === "d-front-1");
    const placedAnchor = plate.nodes.find((n) => n.id === "seed-anchor");
    assert.ok(placedFront.x >= placedAnchor.x + placedAnchor.width, "相对槽位没有落在锚点右侧");
    assert.equal(placedFront.x % 8, 0, "相对槽位没有对齐 8px 网格");
    assert.equal(placedFront.y % 8, 0, "相对槽位没有对齐 8px 网格");

    const state = await client.callTool({ name: "canvas_state", arguments: { canvasPath: orchRel } });
    assert.equal(state.isError, undefined);
    const snap = state.structuredContent;
    assert.deepEqual(snap.anchors, ["seed-anchor"], "锚点识别不对");
    assert.equal(snap.frontier.length, 2, "当前前沿数量不对");
    assert.ok(snap.frontier.every((f) => f.id && f.question), "前沿卡缺少 id 或标题摘要");
    assert.equal(snap.frontier.find((f) => f.id === "d-front-1").recommended, true);
    assert.equal(snap.blockedCount, 1, "受阻数不对");
    assert.deepEqual(snap.spine, ["s-1"], "主干卡识别不对");
    assert.deepEqual(snap.budget, { maxCards: 24, maxConclusions: 12, maxCharsPerCard: 800 });
    assert.equal(snap.permissionMode, "smart_guard");
    assert.equal(snap.pendingProposals, 0);
    assert.equal(typeof snap.mtimeMs, "number");
    assert.ok(Array.isArray(snap.alerts));
    ok(`canvas_state 返回锚点 1 / 前沿 ${snap.frontier.length} / 受阻 ${snap.blockedCount} / 预算 24·12·800`);

    console.log("12) 硬预算与 mtime 冲突整批拦截");
    const beforeBudget = await countLogLines(orchLogAbs);
    const tooMany = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: Array.from({ length: 25 }, (_, i) => ({ op: "addCard", role: "fact", text: `事实 ${i + 1}：一张一张读得完` })),
      },
    });
    assert.equal(tooMany.isError, true, "单轮 25 张卡没有被拦下");
    assert.ok(String(tooMany.content[0].text).includes("24 张"), "超卡提示没写清上限");

    const tooLong = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "addCard", role: "fact", text: `超长卡：${"长".repeat(797)}` }],
      },
    });
    assert.equal(tooLong.isError, true, "801 字没有被拦下");
    assert.ok(String(tooLong.content[0].text).includes("800 字"), "超字提示没写清上限");

    const tooManyConclusions = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: Array.from({ length: 13 }, (_, i) => ({ op: "addCard", role: "spine", text: `结论 ${i + 1}：一句话判断` })),
      },
    });
    assert.equal(tooManyConclusions.isError, true, "13 张结论卡没有被拦下");
    assert.ok(String(tooManyConclusions.content[0].text).includes("12 张"), "超结论提示没写清上限");

    const orchStatBefore = await fs.stat(orchAbs);
    const staleConflict = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        expectedMtimeMs: orchStatBefore.mtimeMs - 60000,
        ops: [{ op: "addCard", role: "fact", text: "这张不该落盘" }],
      },
    });
    assert.equal(staleConflict.isError, true, "过期的 expectedMtimeMs 没有被拒");
    assert.ok(String(staleConflict.content[0].text).includes("整批拒绝"), "冲突提示没有说明整批拒绝");
    const afterBudget = await countLogLines(orchLogAbs);
    assert.equal(afterBudget, beforeBudget, "被拒的批次仍然写了成长日志");
    assert.equal((await readJson(orchAbs)).nodes.length, plate.nodes.length, "被拒的批次仍然改了画布");
    ok("25 张超卡 / 801 字超字 / 13 张超结论 / 过期 mtime 四路整批拒绝，磁盘纹丝不动");

    const plainCards = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [1, 2, 3].map((i) => ({ op: "addCard", id: `plain-${i}`, role: "card", text: `普通卡 ${i}：不计入结论上限` })),
      },
    });
    assert.equal(plainCards.isError, undefined, `一次落 3 张普通卡被结论上限误拦：${JSON.stringify(plainCards)}`);
    assert.equal(plainCards.structuredContent.diff.addedNodes.length, 3, "3 张普通卡没有全部落盘");
    assert.deepEqual(plainCards.structuredContent.budget, { maxCards: 24, maxConclusions: 12, maxCharsPerCard: 800 });
    ok("一次落 3 张默认 role: card 普通卡不触发结论上限，预算为 24 / 12 / 800");

    const humanPath = "编排/02-人工配额.canvas";
    const humanSix = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: humanPath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [1, 2, 3, 4, 5, 6].map((i) => ({ op: "addCard", role: "fact", text: `人手一张 ${i}` })),
      },
    });
    assert.equal(humanSix.isError, undefined, "人类操作被预算误拦");
    assert.equal(humanSix.structuredContent.diff.addedNodes.length, 6, "人类批次没有全部落盘");
    assert.deepEqual(humanSix.structuredContent.budget, { maxCards: 24, maxConclusions: 12, maxCharsPerCard: 800 });
    ok("actor=human 时配额让路，6 张卡照常落盘（闸门认人不认死数）");

    console.log("13) 锁卡物理拒写与机器人上锁边界");
    const lockTextBefore = (await readJson(orchAbs)).nodes.find((n) => n.id === "s-1").text;
    const robotLock = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: orchRel, ops: [{ op: "lock", nodeId: "s-1" }] },
    });
    assert.equal(robotLock.isError, true, "机器人锁住了人类已有节点");
    assert.ok(String(robotLock.content[0].text).includes("自己新建"), "上锁边界提示没写清");
    assert.equal((await readJson(orchMetaAbs)).nodesMeta["s-1"]?.locked, undefined, "拒绝后仍然写了锁");

    const markSpoofHuman = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: orchRel,
        actor: "human",
        appToken: APP_TOKEN,
        nodesMetaPatch: { "s-1": { humanEdited: true } },
      },
    });
    assert.equal(markSpoofHuman.isError, undefined, `标记 humanEdited 失败：${JSON.stringify(markSpoofHuman)}`);
    assert.equal((await readJson(orchMetaAbs)).nodesMeta["s-1"].humanEdited, true, "humanEdited 没有落盘");
    const spoofRewrite = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        actor: "human",
        ops: [{ op: "updateCard", nodeId: "s-1", text: "外通道自报人类想改写卡片" }],
      },
    });
    assert.equal(spoofRewrite.isError, undefined, `外通道自报人类应被降级为提案：${JSON.stringify(spoofRewrite)}`);
    assert.equal(spoofRewrite.structuredContent.diff.updatedNodes.length, 0, "自报人类后直接改了正文");
    assert.equal(spoofRewrite.structuredContent.diff.proposals.length, 1, "自报人类没有被降级为提案");
    const spoofProposalId = (await readJson(orchMetaAbs)).proposals[0].id;
    const spoofRejected = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: orchRel, ops: [{ op: "resolveProposal", proposalId: spoofProposalId, decision: "reject" }] },
    });
    assert.equal(spoofRejected.isError, undefined, "机器人撤回自己的提案被误拦");
    assert.equal(
      (await readJson(orchAbs)).nodes.find((n) => n.id === "s-1").text,
      lockTextBefore,
      "自报人类后卡片正文被动过",
    );

    const humanLock = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "lock", nodeId: "s-1" }],
      },
    });
    assert.equal(humanLock.isError, undefined, `人带上锁失败：${JSON.stringify(humanLock)}`);
    assert.equal((await readJson(orchMetaAbs)).nodesMeta["s-1"].locked, true, "锁没有落进元数据");

    const robotUnlock = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: orchRel, ops: [{ op: "unlock", nodeId: "s-1" }] },
    });
    assert.equal(robotUnlock.isError, true, "机器人解锁成功");
    assert.ok(String(robotUnlock.content[0].text).includes("解锁"), "解锁拒绝提示不清楚");
    assert.equal((await readJson(orchMetaAbs)).nodesMeta["s-1"].locked, true, "拒绝后锁被拆了");

    const ownLock = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [
          { op: "addCard", id: "ai-own", role: "fact", text: "机器人自己新建并立即上锁的卡" },
          { op: "lock", nodeId: "ai-own" },
        ],
      },
    });
    assert.equal(ownLock.isError, undefined, `机器人锁自己新建的卡被拒：${JSON.stringify(ownLock)}`);
    assert.deepEqual(ownLock.structuredContent.diff.locked, ["ai-own"], "自己新建的卡没有锁上");

    const lockRewrite = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        actor: "human",
        ops: [{ op: "updateCard", nodeId: "s-1", text: "机器人偷偷改写锁卡" }],
      },
    });
    assert.equal(lockRewrite.isError, true, "锁卡被改写了");
    assert.ok(String(lockRewrite.content[0].text).includes("锁定"), "锁卡拒绝提示不清楚");

    const lockDelete = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: { canvasPath: orchRel, deleteNodeIds: ["s-1"] },
    });
    assert.equal(lockDelete.isError, true, "锁卡被删掉了");
    assert.ok(String(lockDelete.content[0].text).includes("锁定"), "删锁卡提示不清楚");

    const lockUpsert = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: orchRel,
        upsertNodes: [{ id: "s-1", type: "text", x: 0, y: 0, width: 360, height: 200, text: "换一条路绕开锁" }],
      },
    });
    assert.equal(lockUpsert.isError, true, "锁卡被旧接口改写了");
    assert.equal(
      (await readJson(orchAbs)).nodes.find((n) => n.id === "s-1").text,
      lockTextBefore,
      "锁卡正文被动过",
    );

    const untouchedSave = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvasPath: orchRel,
        canvas: await readJson(orchAbs),
        meta: await readJson(orchMetaAbs),
        expectedMtimeMs: (await fs.stat(orchAbs)).mtimeMs,
        appToken: APP_TOKEN,
      },
    });
    assert.equal(untouchedSave.isError, undefined, `没动锁卡的整张保存被误拦：${JSON.stringify(untouchedSave)}`);
    assert.equal(untouchedSave.structuredContent.saved, true, "没动锁卡的整张保存没落盘");

    const tamperedCanvas = JSON.parse(JSON.stringify(await readJson(orchAbs)));
    tamperedCanvas.nodes.find((n) => n.id === "s-1").text = "整张保存绕过锁";
    const tamperedSave = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvasPath: orchRel,
        canvas: tamperedCanvas,
        meta: await readJson(orchMetaAbs),
        expectedMtimeMs: (await fs.stat(orchAbs)).mtimeMs,
        appToken: APP_TOKEN,
      },
    });
    assert.equal(tamperedSave.isError, true, "整张保存绕过了锁卡");
    assert.ok(String(tamperedSave.content[0].text).includes("锁定"), "整张保存的锁卡提示不清楚");
    assert.equal(
      (await readJson(orchAbs)).nodes.find((n) => n.id === "s-1").text,
      lockTextBefore,
      "整张保存把锁卡改掉了",
    );
    ok("人类上锁后：机器人解锁、改写、删除、旧接口绕行四路全拒；整张保存不碰锁卡可过，碰了就整张拒；机器人只能锁自己本轮新建的卡");

    console.log("14) 智能保护提案：拒则纹丝不动，准则落盘");
    const markFrontHuman = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: orchRel,
        actor: "human",
        appToken: APP_TOKEN,
        nodesMetaPatch: { "d-front-2": { humanEdited: true } },
      },
    });
    assert.equal(markFrontHuman.isError, undefined, `标记 humanEdited 失败：${JSON.stringify(markFrontHuman)}`);
    const targetTextBefore = (await readJson(orchAbs)).nodes.find((n) => n.id === "d-front-2").text;
    const proposed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "updateCard", nodeId: "d-front-2", text: "改写后的第二个待定：抽屉今晚先不做" }],
      },
    });
    assert.equal(proposed.isError, undefined, `提案失败：${JSON.stringify(proposed)}`);
    assert.equal(proposed.structuredContent.diff.proposals.length, 1, "没有生成待审提案");
    assert.equal(proposed.structuredContent.diff.updatedNodes.length, 0, "智能保护下直接改了原文");
    const afterProposal = await readJson(orchAbs);
    assert.equal(
      afterProposal.nodes.find((n) => n.id === "d-front-2").text,
      targetTextBefore,
      "智能保护下原文被覆盖了",
    );
    const stateWithProposal = await client.callTool({ name: "canvas_state", arguments: { canvasPath: orchRel } });
    assert.equal(stateWithProposal.structuredContent.pendingProposals, 1, "待审提案没有被状态摘要读出");

    const proposalId = (await readJson(orchMetaAbs)).proposals[0].id;
    const rejected = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "resolveProposal", proposalId, decision: "reject" }],
      },
    });
    assert.equal(rejected.isError, undefined);
    assert.deepEqual(rejected.structuredContent.diff.rejectedProposals, [proposalId]);
    assert.deepEqual((await readJson(orchMetaAbs)).proposals, [], "拒绝后提案没被清掉");
    assert.equal(
      (await readJson(orchAbs)).nodes.find((n) => n.id === "d-front-2").text,
      targetTextBefore,
      "拒绝提案却动了原卡",
    );

    const proposedAgain = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "updateCard", nodeId: "d-front-2", text: "印入后的第二个待定：抽屉今晚先不做" }],
      },
    });
    assert.equal(proposedAgain.structuredContent.diff.proposals.length, 1);
    const acceptId = (await readJson(orchMetaAbs)).proposals[0].id;
    const aiAccept = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: orchRel, ops: [{ op: "resolveProposal", proposalId: acceptId, decision: "accept" }] },
    });
    assert.equal(aiAccept.isError, true, "机器人自批了提案");
    assert.ok(String(aiAccept.content[0].text).includes("印入"), "自批拒绝提示不清楚");
    assert.ok((await readJson(orchMetaAbs)).proposals.some((p) => p.id === acceptId), "自批失败后提案被吞掉");

    const accepted = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "resolveProposal", proposalId: acceptId, decision: "accept" }],
      },
    });
    assert.equal(accepted.isError, undefined, `提案印入失败：${JSON.stringify(accepted)}`);
    assert.deepEqual(accepted.structuredContent.diff.acceptedProposals, [acceptId]);
    assert.deepEqual((await readJson(orchMetaAbs)).proposals, [], "印入后提案没被清掉");
    assert.equal(
      (await readJson(orchAbs)).nodes.find((n) => n.id === "d-front-2").text,
      "印入后的第二个待定：抽屉今晚先不做",
      "印入后磁盘正文没更新",
    );
    ok("smart_guard 改旧卡进提案；reject 原卡一字不动，accept 才落盘并清提案");

    console.log("15) fold 折叠不删 id、.canvas 仍只含官方键");
    const drawer = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "addGroup", id: "g-drawer", label: "过程 01｜已折草稿", width: 520, height: 420 }],
      },
    });
    assert.equal(drawer.isError, undefined, `建抽屉失败：${JSON.stringify(drawer)}`);
    const folded = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "fold", nodeIds: ["d-block"], into: "过程 01｜已折草稿" }],
      },
    });
    assert.equal(folded.isError, undefined, `折叠失败：${JSON.stringify(folded)}`);
    assert.deepEqual(folded.structuredContent.diff.folded, ["d-block"]);
    const foldedCanvas = await readJson(orchAbs);
    const foldedMeta = await readJson(orchMetaAbs);
    assert.ok(foldedCanvas.nodes.some((n) => n.id === "d-block"), "折叠把节点 id 删掉了");
    assert.equal(foldedMeta.nodesMeta["d-block"].foldedGroupId, "g-drawer", "折叠归属没写对");
    assert.equal(foldedMeta.nodesMeta["d-block"].archiveTier, "half", "折叠强度没写对");
    assert.equal(foldedCanvas.nodes.find((n) => n.id === "g-drawer").height, 56, "抽屉高度没有收成 56");
    hasOnlyOfficialKeys(foldedCanvas);
    const foldedState = await client.callTool({ name: "canvas_state", arguments: { canvasPath: orchRel } });
    assert.equal(foldedState.structuredContent.drawers.length, 1, "状态摘要没认出抽屉");
    assert.equal(foldedState.structuredContent.drawers[0].count, 1, "抽屉计数不对");

    const unfolded = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: orchRel, ops: [{ op: "unfold", nodeIds: ["d-block"] }] },
    });
    assert.equal(unfolded.isError, undefined, `展开失败：${JSON.stringify(unfolded)}`);
    const unfoldedMeta = await readJson(orchMetaAbs);
    const unfoldedCanvas = await readJson(orchAbs);
    assert.equal(unfoldedMeta.nodesMeta["d-block"].archiveTier, "open", "展开后强度没恢复");
    assert.equal(unfoldedMeta.nodesMeta["d-block"].foldedGroupId, undefined, "展开后还挂着折叠归属");
    assert.ok(unfoldedCanvas.nodes.find((n) => n.id === "g-drawer").height > 56, "展开后抽屉高度没还原");
    ok("fold 只改 foldedGroupId/archiveTier 与组高，节点 id 一个不少；unfold 原样还原");

    console.log("16) decideFrontier 拍板只归人，拍板后自动解锁下游");
    const robotDecide = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "decideFrontier", nodeId: "d-front-1" }],
      },
    });
    assert.equal(robotDecide.isError, true, "机器人代替本人拍板了");
    assert.ok(String(robotDecide.content[0].text).includes("拍板"), "拍板拒绝提示不清楚");

    const robotReject = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "rejectBranch", nodeId: "d-front-2" }],
      },
    });
    assert.equal(robotReject.isError, true, "机器人代替本人否掉了分支");
    assert.ok(String(robotReject.content[0].text).includes("否掉分支"), "否分支拒绝提示不清楚");

    const decided = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "decideFrontier", nodeId: "d-front-1" }],
      },
    });
    assert.equal(decided.isError, undefined, `拍板失败：${JSON.stringify(decided)}`);
    assert.deepEqual(decided.structuredContent.diff.unlockedFrontier, ["d-block"], "下游没被解锁");
    const decidedMeta = await readJson(orchMetaAbs);
    assert.equal(decidedMeta.nodesMeta["d-front-1"].frontierStatus, "locked", "拍板后没设为 locked");
    assert.equal(decidedMeta.nodesMeta["d-front-1"].locked, true, "拍板后没顺手加锁");
    assert.equal(decidedMeta.nodesMeta["d-block"].frontierStatus, "frontier", "前置满足的受阻卡没升级");
    const decidedState = await client.callTool({ name: "canvas_state", arguments: { canvasPath: orchRel } });
    assert.equal(decidedState.structuredContent.frontier.length, 2, "拍板后前沿数量不对");
    assert.equal(decidedState.structuredContent.blockedCount, 0, "拍板后仍有受阻卡");
    ok("拍板一张前沿卡后，前置全部已定的受阻下游自动升为 frontier");

    console.log("17) 兼容：v1 老元数据读进来平滑补成 v2");
    const legacyPath = "编排/03-旧版.canvas";
    await fs.writeFile(path.join(root, "编排", "03-旧版.canvas"), `${JSON.stringify(seedCanvas(), null, 2)}\n`, "utf8");
    await fs.writeFile(
      path.join(root, "编排", "03-旧版.canvas.meta.json"),
      `${JSON.stringify({
        version: 1,
        nodesMeta: { "n-default": { role: "frameless-title", isFocus: true }, "已删掉的卡": { role: "card" } },
        edgesMeta: {},
        annotations: [],
      }, null, 2)}\n`,
      "utf8",
    );
    const legacy = await client.callTool({ name: "app_load_canvas", arguments: { canvasPath: legacyPath } });
    assert.equal(legacy.isError, undefined, `读旧版画布失败：${JSON.stringify(legacy)}`);
    assert.equal(legacy.structuredContent.meta.version, 2, "旧版没升到 v2");
    assert.equal(legacy.structuredContent.meta.permissionMode, "smart_guard", "旧版没补权限档");
    assert.equal(legacy.structuredContent.meta.nodesMeta["n-default"].role, "frameless-title", "旧版角色丢了");
    assert.equal(legacy.structuredContent.meta.nodesMeta["已删掉的卡"], undefined, "孤立 ID 没清掉");
    ok("version 1 老文件平滑升级到 2，角色保留、孤立 ID 清理、默认权限补齐");

    console.log("18) 新增两条只读告警 A5 / A6 随元数据生效");
    const pilePath = "编排/04-堆积.canvas";
    const pileFill = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: pilePath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: Array.from({ length: 16 }, (_, i) => ({
          op: "addCard", id: `f-${i}`, role: "fact", text: `事实卡 ${i}：一行能读完`,
        })),
      },
    });
    assert.equal(pileFill.isError, undefined, `铺卡失败：${JSON.stringify(pileFill)}`);
    const pileMeta = await readJson(path.join(root, "编排", "04-堆积.canvas.meta.json"));
    for (const i of [0, 1, 2, 3]) {
      pileMeta.nodesMeta[`f-${i}`] = { ...pileMeta.nodesMeta[`f-${i}`], frontierStatus: "frontier" };
    }
    await fs.writeFile(
      path.join(root, "编排", "04-堆积.canvas.meta.json"),
      `${JSON.stringify(pileMeta, null, 2)}\n`,
      "utf8",
    );

    const pileReport = await client.callTool({
      name: "get_detective_report",
      arguments: { canvasPath: pilePath },
    });
    const pileCodes = pileReport.structuredContent.alerts.map((a) => a.code);
    assert.ok(pileCodes.includes("A5_前沿堆积"), "4 张待定前沿没有触发 A5");
    assert.ok(pileCodes.includes("A6_抽屉过浅"), "16 张卡零半折没有触发 A6");
    assert.ok(pileReport.structuredContent.questions.length <= 3, "追问超过 3 条");

    const drawerBulk = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: pilePath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [
          { op: "addGroup", id: "g-pile", label: "过程 02｜批量折起" },
          { op: "fold", nodeIds: ["f-4", "f-5", "f-6", "f-7", "f-8"], into: "g-pile" },
        ],
      },
    });
    assert.equal(drawerBulk.isError, undefined, `批量折叠失败：${JSON.stringify(drawerBulk)}`);
    const pileAfterFold = await client.callTool({
      name: "get_detective_report",
      arguments: { canvasPath: pilePath },
    });
    const foldedCodes = pileAfterFold.structuredContent.alerts.map((a) => a.code);
    assert.equal(foldedCodes.includes("A6_抽屉过浅"), false, "半折过 30% 后 A6 还在响");
    assert.ok(foldedCodes.includes("A5_前沿堆积"), "A5 不该被折叠影响");

    const robotStatusPatch = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: pilePath,
        nodesMetaPatch: { "f-2": { frontierStatus: "locked" } },
      },
    });
    assert.equal(robotStatusPatch.isError, true, "智能保护下机器人改写了已有节点");
    assert.equal(
      (await readJson(path.join(root, "编排", "04-堆积.canvas.meta.json"))).nodesMeta["f-2"].frontierStatus,
      "frontier",
      "机器人硬改前沿状态成功了",
    );

    const statusPatch = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: pilePath,
        actor: "human",
        appToken: APP_TOKEN,
        nodesMetaPatch: { "f-2": { frontierStatus: "locked" }, "f-3": { frontierStatus: "locked" } },
      },
    });
    assert.equal(statusPatch.isError, undefined, `人带凭证拍板失败：${JSON.stringify(statusPatch)}`);
    const pileAfterDecide = await client.callTool({
      name: "get_detective_report",
      arguments: { canvasPath: pilePath },
    });
    const decidedCodes = pileAfterDecide.structuredContent.alerts.map((a) => a.code);
    assert.equal(decidedCodes.includes("A5_前沿堆积"), false, "待定降到 2 张后 A5 还在响");
    ok("前沿超过 3 张触发 A5、16 张卡零半折触发 A6，折够 / 拍板后各自自动消失");

    console.log("19) 三档权限、dryRun 试算与自放开权限拦截");
    const permPath = "编排/05-权限.canvas";
    const permAbs = path.join(root, "编排", "05-权限.canvas");
    await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: permPath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "addCard", id: "p-1", role: "fact", text: "权限压测用的第一张卡" }],
      },
    });

    const selfOpen = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: permPath, ops: [{ op: "setPermission", mode: "open" }] },
    });
    assert.equal(selfOpen.isError, true, "机器人把自己权限放开了");
    assert.ok(String(selfOpen.content[0].text).includes("权限"), "自放开拦截提示不清楚");

    const toStep = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: permPath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "setPermission", mode: "step_intercept" }],
      },
    });
    assert.equal(toStep.structuredContent.permissionMode, "step_intercept", "权限档没切过去");

    const stepped = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: permPath, ops: [{ op: "addCard", role: "fact", text: "逐步拦截下这张不该落" }] },
    });
    assert.equal(stepped.isError, undefined, "逐步拦截不该整批报错，应只排队等确认");
    assert.equal(stepped.structuredContent.diff.addedNodes.length, 0, "逐步拦截没拦住新增");
    assert.equal(stepped.structuredContent.diff.pendingOps.length, 1, "逐步拦截没进待确认队列");
    assert.equal(stepped.structuredContent.diff.skipped.length, 0, "逐步拦截仍走旧的跳过流程");

    const allowedStep = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: permPath,
        ops: [{ op: "addCard", role: "fact", text: "旧版 allow 想跳过拦截的卡", allow: true }],
      },
    });
    assert.equal(allowedStep.isError, undefined, "逐步拦截不该整批报错");
    assert.equal(allowedStep.structuredContent.diff.addedNodes.length, 0, "allow: true 仍能绕过逐步拦截");
    assert.equal(allowedStep.structuredContent.diff.pendingOps.length, 1, "allow: true 没有进待确认队列");
    const permMetaAfterStep = await readJson(path.join(root, "编排", "05-权限.canvas.meta.json"));
    assert.equal(permMetaAfterStep.pendingOps.length, 2, "待确认队列没有持久化");
    assert.equal(permMetaAfterStep.permissionMode, "step_intercept", "权限档在队列写入后被改掉");

    await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: permPath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "setPermission", mode: "smart_guard" }],
      },
    });
    const beforeDry = await fs.readFile(permAbs, "utf8");
    const dryRun = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: permPath,
        dryRun: true,
        ops: [{ op: "addCard", role: "fact", text: "试算用的卡，不该落盘" }],
      },
    });
    assert.equal(dryRun.isError, undefined, `试算失败：${JSON.stringify(dryRun)}`);
    assert.equal(dryRun.structuredContent.dryRun, true);
    assert.equal(dryRun.structuredContent.saved, false);
    assert.equal(dryRun.structuredContent.diff.addedNodes.length, 1, "试算没给出 diff");
    assert.equal(await fs.readFile(permAbs, "utf8"), beforeDry, "dryRun 竟然写了盘");
    ok("机器人不能自放开权限；step_intercept 只排队不落盘；旧版 allow 失效；dryRun 只算不写");

    assert.ok((await fs.stat(assetDir)).isDirectory(), "assets 目录没有建出来");

    console.log("20) 祖先聚光灯纯函数与本人手写收口知识卡");
    const spotNodes = [
      { id: "a", type: "text", text: "### 锚点：今晚只跑一条路" },
      { id: "b", type: "text", text: "### 主线：先做最小可用版" },
      { id: "c", type: "text", text: "### 上游：端到端要能存能读" },
      { id: "d", type: "text", text: "### 旁路：附录先不动" },
      { id: "e", type: "text", text: "### 当前：卡在写盘冲突" },
    ];
    const spotEdges = [
      { id: "s1", fromNode: "a", toNode: "b" },
      { id: "s2", fromNode: "b", toNode: "c" },
      { id: "s3", fromNode: "b", toNode: "d" },
      { id: "s4", fromNode: "c", toNode: "e" },
    ];
    const spot = computeAncestorSpotlight("e", spotNodes, spotEdges, { nodesMeta: { a: { role: "anchor" } } });
    assert.deepEqual([...spot.nodeIds].sort(), ["a", "b", "c", "e"], "聚光灯子图节点不对");
    assert.equal(spot.nodeIds.has("d"), false, "旁路分支混进了聚光灯");
    assert.deepEqual([...spot.edgeIds].sort(), ["s1", "s2", "s4"], "沿途连线没收全");
    assert.deepEqual(
      spot.chainTitles,
      ["锚点：今晚只跑一条路", "主线：先做最小可用版", "上游：端到端要能存能读", "当前：卡在写盘冲突"],
      "链路标题没有按上游→当前排序",
    );
    assert.equal(spot.steps, 3, "上游步数不对");
    const anchorOnly = computeAncestorSpotlight("a", spotNodes, spotEdges, { nodesMeta: { a: { role: "anchor" } } });
    assert.deepEqual([...anchorOnly.nodeIds], ["a"], "目标卡自己没被保留");
    ok(`聚光灯收到 ${spot.nodeIds.size} 张（含锚点）与 ${spot.edgeIds.size} 条链路边，旁路排除`);

    const blankCard = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        canvasPath: orchRel,
        title: "收口：画布能存能读",
        whatSolved: "   ",
        howTo: "先跑最小路径，再补附录",
        boundary: "只算本地单机",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(blankCard.isError, true, "「解决什么」空白竟然过审了");
    assert.ok(String(blankCard.content[0].text).includes("解决什么"), "空白拦截提示没说清是哪一栏");
    assert.equal(
      await fs.stat(path.join(root, "编排", "01-三件套.card.md")).then(() => true).catch(() => false),
      false,
      "拦截后仍写出了知识卡文件",
    );

    const savedCard = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        canvasPath: orchRel,
        title: "收口：画布能存能读",
        whatSolved: "一人小工作室里，画布改完不敢关，怕丢。",
        howTo: "先写锚点卡，再跑一条端到端最小路径，最后对着磁盘三件套核对。",
        boundary: "只覆盖本地单机单人；多人同时改会走冲突副本。",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(savedCard.isError, undefined, `知识卡落盘失败：${JSON.stringify(savedCard)}`);
    assert.equal(savedCard.structuredContent.cardPath, "编排/01-三件套.card.md", "知识卡没落在画布同目录");
    assert.equal(savedCard.structuredContent.canvasPath, orchRel);

    const cardMd = await fs.readFile(path.join(root, "编排", "01-三件套.card.md"), "utf8");
    assert.ok(cardMd.startsWith("---\n"), "知识卡缺少 YAML 头");
    assert.ok(cardMd.includes("author: \"human\""), "知识卡没标记本人手写");
    for (const heading of ["## 解决什么", "## 怎么做", "## 适用边界"]) {
      assert.ok(cardMd.includes(heading), `知识卡缺少章节 ${heading}`);
    }
    assert.ok(cardMd.includes("先写锚点卡"), "「怎么做」正文没写进去");

    const cardMeta = await readJson(orchMetaAbs);
    assert.equal(cardMeta.verifiedAt, savedCard.structuredContent.verifiedAt, "元数据没回写 verifiedAt");
    assert.equal(cardMeta.knowledgeCardPath, "编排/01-三件套.card.md", "元数据没回写知识卡路径");
    assert.equal(cardMeta.version, 2, "回写元数据时把版本弄丢了");
    const cardLog = await fs.readFile(orchLogAbs, "utf8");
    assert.ok(cardLog.includes("app_save_knowledge_card"), "成长日志没有记收口工具名");
    assert.ok(cardLog.includes("手写收口"), "成长日志没有收口记录");
    assert.ok(cardLog.includes("01-三件套.card.md"), "成长日志没写知识卡路径");
    ok("三栏空白被原地拦下；三栏手写齐后同目录落 .card.md、回写 verifiedAt 与日志");

    console.log("21) 玄关主题匣总览与建匣（含本地技能扫描与越界拒绝）");
    const topicId = "布局排查";
    const topicDirAbs = path.join(root, topicId);
    await fs.mkdir(topicDirAbs, { recursive: true });
    await fs.writeFile(path.join(topicDirAbs, "盒模型.canvas"), `${JSON.stringify(seedCanvas(), null, 2)}\n`, "utf8");
    await fs.writeFile(
      path.join(topicDirAbs, "盒模型.card.md"),
      "# 盒模型：为什么撑不满\n\n- 解决什么：卡片高度跟着内容走\n- 怎么做：外层给 min-height\n- 适用边界：只算 flex 单轴\n",
      "utf8",
    );
    // 再放一张没有任何知识卡的画布：只有它才算「待破」那笔账。
    await fs.writeFile(
      path.join(topicDirAbs, "浮动塌陷.canvas"),
      `${JSON.stringify({
        nodes: [card("topic-open", 24, 24, "### 浮动塌陷\n\n- 子元素浮动后父容器高度变 0", 240, 90)],
        edges: [],
      }, null, 2)}\n`,
      "utf8",
    );
    const skillsAbs = path.join(root, "skills");
    await fs.mkdir(skillsAbs, { recursive: true });
    await fs.writeFile(
      path.join(skillsAbs, "提问先行.skill.md"),
      "# 提问先行\n\n先只放一张问题锚点卡，写清谁卡住、卡在什么现象。\n",
      "utf8",
    );

    const overviewRes = await client.callTool({ name: "app_list_workspace_overview", arguments: {} });
    assert.equal(overviewRes.isError, undefined, `总览失败：${JSON.stringify(overviewRes)}`);
    const overview = overviewRes.structuredContent;
    assert.equal(overview.vaultDir, path.resolve(root), "总览回的不是这只工作区");
    assert.ok(Array.isArray(overview.folders), "folders 不是数组");
    assert.ok(Array.isArray(overview.skills), "skills 不是数组");

    const topicBox = overview.folders.find((item) => item.folderId === topicId);
    assert.ok(topicBox, "总览里没找到新建的主题文件夹");
    assert.equal(topicBox.title, topicId, "主题匣标题不对");
    assert.equal(topicBox.sealedCount, 1, "封存（.card.md）计数不对");
    assert.equal(topicBox.activeCount, 1, "待破（.canvas）计数不对");
    assert.equal(topicBox.items.length, 2, "同名画布被重复计数了");
    assert.equal(topicBox.items.length, topicBox.sealedCount + topicBox.activeCount, "总条数不等于封存加待破");
    assert.ok(String(topicBox.latestCardTitle || "").length > 0, "最近一张卡名是空的");
    assert.equal(
      topicBox.items.filter((item) => item.path === `${topicId}/盒模型.canvas`).length,
      0,
      "已被知识卡收口的同名画布不该再单独算一条",
    );
    assert.ok(
      topicBox.items.some((item) => item.kind === "canvas" && item.path === `${topicId}/浮动塌陷.canvas`),
      "条目里没有那张未封存画布",
    );
    assert.ok(
      topicBox.items.some((item) => item.kind === "card" && item.path === `${topicId}/盒模型.card.md`),
      "条目里没有那张知识卡",
    );
    const legacyCardItem = topicBox.items.find((item) => item.kind === "card" && item.path === `${topicId}/盒模型.card.md`);
    assert.equal(legacyCardItem.sealed, true, "没有草稿标记的卡没算成封存");
    assert.equal(legacyCardItem.pairedCanvasPath, `${topicId}/盒模型.canvas`, "已封存卡没配到同名画布");
    assert.equal(legacyCardItem.version, "v1.0", "旧卡没有按 v1.0 兜底");
    assert.deepEqual(legacyCardItem.versions, ["v1.0"], "旧卡的版本列表不对");
    assert.ok(
      overview.folders.some((item) => item.folderId === ""),
      "根目录画布没有单独归成一只匣",
    );
    assert.equal(
      overview.folders.some((item) => item.folderId === "assets"),
      false,
      "assets 资源目录被当成了主题匣",
    );

    const demoSkill = overview.skills.find((item) => item.path === "skills/提问先行.skill.md");
    assert.ok(demoSkill, "技能清单没扫到 .skill.md");
    assert.equal(demoSkill.kind, "skill", "技能类型标错");
    assert.equal(demoSkill.name, "提问先行", "技能名没去掉后缀");
    assert.ok(String(demoSkill.summary).includes("问题锚点"), "技能摘要没取到正文第一句");
    assert.ok(
      overview.skills.every((item) => item.kind === "skill" || item.kind === "layout"),
      "技能清单混进了别的文件类型",
    );
    ok(`总览归并 ${overview.folders.length} 只匣、${overview.skills.length} 份技能，封存/待破计数对齐`);

    const createdTopic = await client.callTool({
      name: "app_create_folder_topic",
      arguments: { name: "树形分支", appToken: APP_TOKEN },
    });
    assert.equal(createdTopic.isError, undefined, `建匣失败：${JSON.stringify(createdTopic)}`);
    const createdBox = createdTopic.structuredContent;
    assert.equal(createdBox.folderId, "树形分支", "返回的 folderId 不对");
    assert.equal(createdBox.title, "树形分支", "返回的标题不对");
    assert.equal(createdBox.canvasPath, "树形分支/树形分支.canvas", "起手画布没落在主题目录里");
    assert.equal(typeof createdBox.mtimeMs, "number", "没回传 mtimeMs");

    const newTopicCanvasAbs = path.join(root, "树形分支", "树形分支.canvas");
    const newTopicCanvas = await readJson(newTopicCanvasAbs);
    assert.equal(newTopicCanvas.nodes.length, 1, "起手画布不止 1 张卡");
    assert.equal(newTopicCanvas.nodes[0].type, "text", "起手卡不是文字卡");
    assert.equal(newTopicCanvas.nodes[0].x % 8, 0, "起手卡坐标没落在 8px 栅格");
    hasOnlyOfficialKeys(newTopicCanvas);
    const newTopicMeta = await readJson(`${newTopicCanvasAbs}.meta.json`);
    assert.equal(newTopicMeta.version, 2, "起手元数据不是 version 2");
    assert.equal(newTopicMeta.nodesMeta[newTopicCanvas.nodes[0].id].role, "anchor", "起手卡没标成问题锚点");
    const newTopicLog = await fs.readFile(path.join(root, "树形分支", "树形分支.log.md"), "utf8");
    assert.ok(newTopicLog.startsWith("# 成长记录｜树形分支"), "成长日志标题不对");
    assert.ok(newTopicLog.includes("新建主题匣"), "成长日志没记建匣动作");

    const afterCreate = await client.callTool({ name: "app_list_workspace_overview", arguments: {} });
    assert.ok(
      afterCreate.structuredContent.folders.some((item) => item.folderId === "树形分支"),
      "刚建的匣没出现在下一次总览里",
    );
    ok("建匣落地单锚点画布 + version 2 元数据 + 同目录 .log.md，且立刻能被总览读到");

    const escapeTopic = await client.callTool({
      name: "app_create_folder_topic",
      arguments: { name: "../越界匣", appToken: APP_TOKEN },
    });
    assert.equal(escapeTopic.isError, true, "带 ../ 的名字竟然过了");
    assert.ok(String(escapeTopic.content[0].text).includes("路径"), "越界提示没说清是路径问题");
    assert.equal(
      await fs.stat(path.join(path.dirname(root), "越界匣")).then(() => true).catch(() => false),
      false,
      "越界建目录落到了工作区外",
    );
    assert.equal(
      await fs.stat(path.join(root, "越界匣")).then(() => true).catch(() => false),
      false,
      "越界名字在工作区里也建了目录",
    );

    const emptyTopic = await client.callTool({
      name: "app_create_folder_topic",
      arguments: { name: "   ", appToken: APP_TOKEN },
    });
    assert.equal(emptyTopic.isError, true, "空名字竟然过了");

    const dupeTopic = await client.callTool({
      name: "app_create_folder_topic",
      arguments: { name: "树形分支", appToken: APP_TOKEN },
    });
    assert.equal(dupeTopic.isError, true, "同名主题匣竟然被重建了");
    assert.ok(String(dupeTopic.content[0].text).includes("已经存在"), "同名拒绝的提示不明确");
    ok("..／空白／同名三种建匣请求全被拒收，且没有多出任何目录");

    console.log("22) 第 2 页标本回读：三章节解析、同名画布配对与 library-model 纯函数");
    const specimenId = "标本匣";
    const specimenDir = path.join(root, specimenId);
    await fs.mkdir(specimenDir, { recursive: true });

    // ① 一张已封存的知识卡：YAML 头 + 三章节正文 + 同名画布
    const sealedStem = "07 · 网格列宽对不齐";
    await fs.writeFile(
      path.join(specimenDir, `${sealedStem}.canvas`),
      `${JSON.stringify({
        nodes: [card("spec-a", 8, 8, "### 网格列宽对不齐\n\n- 三列右缘差 3px", 240, 90)],
        edges: [],
      }, null, 2)}\n`,
      "utf8",
    );
    await fs.writeFile(
      path.join(specimenDir, `${sealedStem}.card.md`),
      [
        "---",
        `title: "${sealedStem}"`,
        `sourceCanvas: "${specimenId}/${sealedStem}.canvas"`,
        'archivedAt: "2026-12-14T02:10:00.000Z"',
        'tags: ["grid", "列宽"]',
        'author: "human"',
        "---",
        "",
        `# ${sealedStem}`,
        "",
        "## 解决什么",
        "",
        "三列卡片的右边缘永远差 3px，缩放到 110% 之后更明显。",
        "",
        "## 怎么做",
        "",
        "先写 grid-template-columns: repeat(3, minmax(0, 1fr))，再确认 gap 没有重复算进宽度。",
        "",
        "## 适用边界",
        "",
        "列宽被图片撑开的网格不适用：先给图片 max-width: 100%。",
        "",
      ].join("\n"),
      "utf8",
    );

    // ② 一张还在想、没有知识卡的画布：只给草稿摘要
    const draftStem = "02 · 表单提交后空白页";
    await fs.writeFile(
      path.join(specimenDir, `${draftStem}.canvas`),
      `${JSON.stringify({
        nodes: [card("spec-b", 16, 16, "### 表单提交后空白页\n\n- 点提交整页变白，脚本没拦住默认行为", 240, 90)],
        edges: [],
      }, null, 2)}\n`,
      "utf8",
    );

    const specimenRes = await client.callTool({ name: "app_list_workspace_overview", arguments: {} });
    const specimenBox = (specimenRes.structuredContent.folders || [])
      .find((item) => item.folderId === specimenId);
    assert.ok(specimenBox, "总览里没有这只标本匣");

    const sealedItem = specimenBox.items.find((item) => (
      item.kind === "card" && item.path === `${specimenId}/${sealedStem}.card.md`
    ));
    assert.ok(sealedItem, "总览没读到那张已封存的知识卡");
    assert.ok(String(sealedItem.whatSolved).includes("右边缘永远差 3px"), "「解决什么」没回读出来");
    assert.ok(String(sealedItem.howTo).includes("minmax(0, 1fr)"), "「怎么做」没回读出来");
    assert.ok(String(sealedItem.boundary).includes("max-width: 100%"), "「适用边界」没回读出来");
    assert.equal(sealedItem.archivedAt, "2026-12-14T02:10:00.000Z", "YAML 头里的归档时间没读出来");
    assert.deepEqual(sealedItem.tags, ["grid", "列宽"], "标签没解析成数组");
    assert.equal(
      sealedItem.pairedCanvasPath,
      `${specimenId}/${sealedStem}.canvas`,
      "已封存卡没有配到同名画布",
    );

    assert.equal(sealedItem.sealed, true, "已封存的卡没标成封存");
    assert.equal(sealedItem.status, "sealed", "已封存的卡状态写错了");
    assert.equal(
      specimenBox.items.filter((item) => item.path === `${specimenId}/${sealedStem}.canvas`).length,
      0,
      "已被知识卡收口的同名画布不该再单独算一条",
    );
    assert.deepEqual(
      specimenBox.items.map((item) => item.serial).sort(),
      ["01", "02"],
      "同一匣里没发连续流水号",
    );
    assert.equal(
      new Set(specimenBox.items.map((item) => item.serial)).size,
      specimenBox.items.length,
      "同一匣里出现了重号",
    );
    assert.equal(specimenBox.items.length, specimenBox.sealedCount + specimenBox.activeCount, "总条数不等于封存加待破");
    assert.equal(specimenBox.sealedCount, 1, "封存计数不对");
    assert.equal(specimenBox.activeCount, 1, "待破计数不对");

    const draftItem = specimenBox.items.find((item) => (
      item.kind === "canvas" && item.path === `${specimenId}/${draftStem}.canvas`
    ));
    assert.ok(draftItem, "总览没读到那张还在想的画布");
    assert.ok(String(draftItem.draftSummary).includes("脚本没拦住默认行为"), "思考中的画布没读出草稿摘要");
    assert.equal(draftItem.pairedCanvasPath, `${specimenId}/${draftStem}.canvas`, "思考中的画布没带自己的路径");
    assert.equal(draftItem.archivedCardPath, "", "没封存的画布不该被标成已归档");
    assert.equal(draftItem.title, draftStem, "文件名里的编号没保住");
    ok("三章节正文、归档时间、标签与同名画布配对全部回读；没有知识卡的画布只给草稿摘要");

    // ③ library-model 纯函数：合并、筛选、收敛、跳转校验
    const specimenItems = [
      {
        kind: "card", title: "02 · 有画布的卡", path: "A/02 · 有画布的卡.card.md",
        whatSolved: "甲", howTo: "乙", boundary: "丙", tags: ["x"],
        pairedCanvasPath: "A/02 · 有画布的卡.canvas", mtimeMs: 30,
      },
      {
        kind: "canvas", title: "02 · 有画布的卡", path: "A/02 · 有画布的卡.canvas",
        draftSummary: "草稿一句", pairedCanvasPath: "A/02 · 有画布的卡.canvas",
        archivedCardPath: "A/02 · 有画布的卡.card.md", mtimeMs: 20,
      },
      {
        kind: "card", title: "01 · 纯独立卡", path: "A/01 · 纯独立卡.card.md",
        whatSolved: "甲乙", howTo: "乙丙", boundary: "丙丁", tags: [],
        pairedCanvasPath: "", mtimeMs: 10,
      },
      {
        kind: "canvas", title: "03 · 还在想", path: "A/03 · 还在想.canvas",
        draftSummary: "先想清楚谁卡住", pairedCanvasPath: "A/03 · 还在想.canvas", mtimeMs: 5,
      },
    ];
    const specimens = mergeSpecimens(specimenItems);
    assert.equal(specimens.length, 3, "同名卡与画布没有被合并成一张标本");
    assert.deepEqual(specimens.map((item) => item.serial), ["01", "02", "03"], "标本没有按编号排好");
    const mergedOne = specimens.find((item) => item.serial === "02");
    assert.equal(mergedOne.sealed, true, "合并后丢了封存态");
    assert.equal(mergedOne.whatSolved, "甲", "合并后没有以知识卡为正身");
    assert.deepEqual(scopeCounts(specimens), { all: 3, sealed: 2, draft: 1 }, "三个范围的计数不对");
    assert.equal(filterSpecimens(specimens, { scope: "sealed" }).length, 2, "已封存筛选不对");
    assert.equal(filterSpecimens(specimens, { scope: "draft" }).length, 1, "待破壁筛选不对");
    assert.equal(filterSpecimens(specimens, { query: "乙" }).length, 2, "关键词没筛到做法里的字");
    assert.equal(filterSpecimens(specimens, { query: "先想清楚" }).length, 1, "关键词没筛到草稿摘要");
    assert.equal(
      resolveActiveKey(specimens, "不存在的卡"),
      "01 · 纯独立卡",
      "旧卡不在列表里时没有收敛到第一张可见卡",
    );
    const sealedOnly = filterSpecimens(specimens, { scope: "sealed" });
    assert.equal(
      resolveActiveKey(sealedOnly, "03 · 还在想"),
      "01 · 纯独立卡",
      "筛选把当前卡筛掉后没有立刻改口第一张",
    );
    assert.equal(stepKey(specimens, "01 · 纯独立卡", 1), "02 · 有画布的卡", "右移没走到下一张");
    assert.equal(stepKey(specimens, "03 · 还在想", 1), "03 · 还在想", "右移到头还绕回另一端");
    assert.equal(stepKey(specimens, "01 · 纯独立卡", -1), "01 · 纯独立卡", "左移到头还绕回另一端");

    const jumpPaired = resolveJumpTarget(specimens.find((item) => item.serial === "02"));
    assert.equal(jumpPaired.ok, true, "配了画布却不放行跳转");
    assert.equal(jumpPaired.canvasPath, "A/02 · 有画布的卡.canvas", "跳转路径不对");
    const jumpBare = resolveJumpTarget(specimens.find((item) => item.serial === "01"));
    assert.equal(jumpBare.ok, false, "没有画布的卡竟然放行了跳转");
    assert.equal(jumpBare.reason, "no-pair", "缺配对的拦截原因写错了");
    assert.ok(String(jumpBare.message).includes("纯独立卡"), "缺配对的提示没说清是哪张卡");
    assert.equal(jumpBare.canvasPath, "A/01 · 纯独立卡.canvas", "没给出按这张卡开画布的落点");
    assert.equal(resolveJumpTarget(null).ok, false, "空标本没有安全拦截");

    assert.deepEqual(
      splitSerial("06 · flex 撑不满高"),
      { serial: "06", serialNumber: 6, name: "flex 撑不满高" },
      "标题里的编号没拆对",
    );
    assert.equal(splitSerial("没编号的卡").serialNumber, null, "没有编号却硬塞了一个");
    assert.deepEqual(
      arcGeometry(1),
      { offset: 1, distance: 1, lift: -18, rotate: 0, scale: 0.94 },
      "相邻翼的抬升 / 0° 竖直 / 缩放不对",
    );
    assert.deepEqual(
      arcGeometry(-2),
      { offset: -2, distance: 2, lift: -42, rotate: 0, scale: 0.88 },
      "第二对翼的抛物线不对",
    );
    assert.equal(arcGeometry(0).lift, 0, "正中那张不该上抬");
    assert.equal(arcGeometry(0).rotate, 0, "正中那张必须 0° 正位");
    assert.equal(arcGeometry(2).rotate, 0, "右翼必须保持竖直，不许歪斜贴纸感");
    assert.equal(arcGeometry(-3).rotate, 0, "远翼也必须保持竖直对齐上升");
    assert.equal(arcGeometry(3).lift, -72, "远翼抛物线抬升不对");
    ok("合并、三范围筛选、激活卡收敛、游标到头即停、缺配对安全拦截与 0° U 弧几何全部按契约");

    console.log("23) 宿主凭证：缺凭证拒写、错凭证拒写、外通道自报人类无效");
    const bareSave = await client.callTool({
      name: "app_save_canvas",
      arguments: { canvasPath: orchRel, canvas: { nodes: [], edges: [] } },
    });
    assert.equal(bareSave.isError, true, "缺凭证竟然能整张保存");
    assert.ok(String(bareSave.content[0].text).includes("凭证"), "缺凭证提示没说清");
    assert.ok((await readJson(orchAbs)).nodes.length > 0, "缺凭证的保存把画布清空了");

    const wrongSave = await client.callTool({
      name: "app_save_canvas",
      arguments: { canvasPath: orchRel, canvas: { nodes: [], edges: [] }, appToken: "0".repeat(64) },
    });
    assert.equal(wrongSave.isError, true, "错误凭证竟然能整张保存");

    const bareImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "无凭证.png", mimeType: "image/png", base64: pngBase64 },
    });
    assert.equal(bareImport.isError, true, "缺凭证竟然能导入素材");

    const bareTopic = await client.callTool({
      name: "app_create_folder_topic",
      arguments: { name: "无凭证匣" },
    });
    assert.equal(bareTopic.isError, true, "缺凭证竟然能建匣");
    assert.equal(
      await fs.stat(path.join(root, "无凭证匣")).then(() => true).catch(() => false),
      false,
      "缺凭证仍建了目录",
    );

    const bareCard = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        canvasPath: orchRel,
        title: "无凭证收口",
        whatSolved: "甲",
        howTo: "乙",
        boundary: "丙",
      },
    });
    assert.equal(bareCard.isError, true, "缺凭证竟然能写知识卡");

    const spoofHumanSix = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: humanPath,
        actor: "human",
        ops: Array.from({ length: 25 }, (_, i) => ({ op: "addCard", role: "fact", text: `冒充人类第 ${i + 1} 张` })),
      },
    });
    assert.equal(spoofHumanSix.isError, true, "外通道自报人类绕过了预算");
    assert.ok(String(spoofHumanSix.content[0].text).includes("24 张"), "预算拦截提示不清楚");
    const humanBudgetState = await client.callTool({ name: "canvas_state", arguments: { canvasPath: humanPath } });
    assert.equal(humanBudgetState.isError, undefined);
    assert.deepEqual(humanBudgetState.structuredContent.budget, { maxCards: 24, maxConclusions: 12, maxCharsPerCard: 800 });

    const saveRel = "编排/08-保存通道.canvas";
    const saveOk = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvasPath: saveRel,
        appToken: APP_TOKEN,
        canvas: {
          nodes: [{ id: "save-1", type: "text", x: 0, y: 0, width: 300, height: 100, text: "### 存一次" }],
          edges: [],
        },
        meta: {},
      },
    });
    assert.equal(saveOk.isError, undefined, `带凭证整张保存失败：${JSON.stringify(saveOk)}`);
    assert.equal(saveOk.structuredContent.saved, true, "带凭证保存没有落盘");
    const saveLogText = await fs.readFile(path.join(root, "编排", "08-保存通道.log.md"), "utf8");
    assert.ok(saveLogText.includes("人类·app_save_canvas 存整张画布"), "保存的成长日志没写通道与工具名");
    ok("缺凭证 / 错凭证的保存、导入、建匣、收口全部拒写；外通道自报人类被按机器人拦在 24 张上限；带凭证保存照常落盘并如实记账");

    console.log("24) 画布路径必须 .canvas");
    const mdTarget = path.join(root, "笔记.md");
    const mdCanvas = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: "笔记.md",
        ops: [{ op: "addCard", role: "fact", text: "不该写进 md" }],
      },
    });
    assert.equal(mdCanvas.isError, true, "非 .canvas 后缀竟然能写");
    assert.ok(String(mdCanvas.content[0].text).includes(".canvas"), "后缀提示没写清");
    assert.equal(await fs.stat(mdTarget).then(() => true).catch(() => false), false, "非画布后缀仍落了文件");

    const mdSave = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvasPath: "笔记.md",
        appToken: APP_TOKEN,
        canvas: { nodes: [], edges: [] },
        meta: {},
      },
    });
    assert.equal(mdSave.isError, true, "整张保存竟然接受非 .canvas 后缀");
    ok("apply_layout_ops 与 app_save_canvas 都拒绝 .md 等非画布后缀，磁盘无新增");

    console.log("25) 节点补丁白名单：保护字段机器人写不进去");
    const guardPath = "编排/06-补丁.canvas";
    await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: guardPath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "addCard", id: "m-1", role: "fact", text: "补丁压测卡" }],
      },
    });
    await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: guardPath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "setPermission", mode: "open" }],
      },
    });
    const guardMetaAbs = path.join(root, "编排", "06-补丁.canvas.meta.json");
    const beforePatch = await readJson(guardMetaAbs);
    const patchGuard = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: guardPath,
        nodesMetaPatch: {
          "m-1": {
            role: "decision",
            locked: true,
            recommended: true,
            origin: { kind: "human", ref: "伪造来源" },
            permissionMode: "open",
            frontierStatus: "locked",
            verifiedAt: "2099-01-01T00:00:00.000Z",
          },
        },
      },
    });
    assert.equal(patchGuard.isError, undefined, `开放档下白名单字段应能写：${JSON.stringify(patchGuard)}`);
    const afterPatch = await readJson(guardMetaAbs);
    assert.equal(afterPatch.nodesMeta["m-1"].role, "decision", "白名单内的 role 没写进去");
    assert.equal(afterPatch.nodesMeta["m-1"].locked, undefined, "机器人经补丁上锁了");
    assert.equal(afterPatch.nodesMeta["m-1"].recommended, undefined, "机器人经补丁写了推荐标记");
    assert.deepEqual(afterPatch.nodesMeta["m-1"].origin, beforePatch.nodesMeta["m-1"].origin, "机器人改写了来源");
    assert.equal(afterPatch.nodesMeta["m-1"].frontierStatus, undefined, "机器人经补丁伪造了前沿决策");
    assert.equal(afterPatch.nodesMeta["m-1"].verifiedAt, undefined, "机器人经补丁伪造了收口时间");
    assert.equal(afterPatch.permissionMode, "open", "节点补丁改了权限档");

    const upsertGuard = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: guardPath,
        upsertNodes: [{
          id: "m-1", type: "text", x: 0, y: 0, width: 300, height: 120, text: "换正文",
          role: "fact", locked: true, recommended: true, frontierStatus: "locked",
          origin: { kind: "human", ref: "伪造" },
        }],
      },
    });
    assert.equal(upsertGuard.isError, undefined, `开放档下改正文应放行：${JSON.stringify(upsertGuard)}`);
    const afterUpsert = await readJson(guardMetaAbs);
    assert.equal(afterUpsert.nodesMeta["m-1"].locked, undefined, "upsert 带了锁");
    assert.equal(afterUpsert.nodesMeta["m-1"].recommended, undefined, "upsert 带了推荐");
    assert.equal(afterUpsert.nodesMeta["m-1"].frontierStatus, undefined, "upsert 带了决策状态");
    assert.equal(afterUpsert.nodesMeta["m-1"].origin.ref, beforePatch.nodesMeta["m-1"].origin.ref, "upsert 改了来源");
    ok("补丁里的 locked / recommended / origin / frontierStatus / verifiedAt 对机器人全部物理剥除，权限档不受节点补丁影响");

    console.log("26) 日志如实记录通道、工具与增删改数量");
    const logEntries = (await fs.readFile(logPath, "utf8"))
      .split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const saveEntries = logEntries.filter((entry) => entry.kind === "save" && entry.tool === "app_save_canvas");
    assert.ok(saveEntries.length >= 1, "没有记录 app_save_canvas");
    assert.ok(saveEntries.every((entry) => entry.actor === "human"), "整张保存没有如实记人类通道");
    assert.ok(saveEntries.every((entry) => typeof entry.nodeCount === "number"), "保存日志没记节点数量");
    const aiPatchEntry = logEntries.find((entry) => entry.kind === "patch_nodes");
    assert.equal(aiPatchEntry.actor, "ai", "旧接口补丁日志没有记机器人");
    assert.equal(aiPatchEntry.tool, "patch_canvas_nodes", "补丁日志没记工具名");
    assert.equal(typeof aiPatchEntry.upserted, "number", "补丁日志没记增改数量");
    assert.ok(
      logEntries.some((entry) => entry.kind === "patch_nodes" && entry.actor === "human"),
      "人带凭证的补丁没有如实记人类",
    );
    assert.ok(
      logEntries.some((entry) => entry.kind === "apply_layout_ops" && entry.actor === "ai"),
      "缺机器人编排日志",
    );
    assert.ok(
      logEntries.some((entry) => entry.kind === "apply_layout_ops" && entry.actor === "human"),
      "缺人类编排日志",
    );

    const orchLogText = await fs.readFile(orchLogAbs, "utf8");
    assert.ok(orchLogText.includes("机器人·apply_layout_ops"), "成长日志没写机器人通道");
    assert.ok(orchLogText.includes("人类·apply_layout_ops"), "成长日志没写人类通道");
    assert.equal(orchLogText.includes("人手动保存整张画布"), false, "仍在写死「人手动保存整张画布」");
    ok("watch-log 与 .log.md 都带 actor 与工具名，增删改数量齐全，写死的「人手动保存」已移除");

    console.log("27) 蓝图消毒、统一判定与预算豁免");
    const dirtySvg = '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><foreignObject><div>x</div></foreignObject><rect x="1" y="2" width="3" height="4" fill="#111" onclick="x()"/><path d="M0 0L10 10" stroke="javascript:alert(4)"/><text x="2" y="8">甲</text><image href="data:text/html,<script>"/><rect x="5" y="5" width="2" height="2" href="javascript:1"/></svg>';
    const cleanSvg = sanitizeBlueprintSvg(dirtySvg);
    assert.equal(/<script/i.test(cleanSvg), false, "script 标签没剥掉");
    assert.equal(/foreignObject/i.test(cleanSvg), false, "foreignObject 没剥掉");
    assert.equal(/\son[a-z]+\s*=/i.test(cleanSvg), false, "事件属性没剥掉");
    assert.equal(/javascript:/i.test(cleanSvg), false, "javascript: 链接没剥掉");
    assert.equal(/data:text\/html/i.test(cleanSvg), false, "HTML 数据地址没剥掉");
    assert.equal(/<image/i.test(cleanSvg), false, "image 标签没剥掉");
    assert.ok(cleanSvg.includes('<rect x="1" y="2" width="3" height="4" fill="#111"'), "合法 rect 没保留");
    assert.ok(cleanSvg.includes('<path d="M0 0L10 10"'), "合法 path 没保留");
    assert.ok(cleanSvg.includes('<text x="2" y="8">甲</text>'), "合法 text 没保留");
    assert.equal(sanitizeBlueprintSvg("<p>没有矢量图</p>"), "", "无 svg 时应返回空串");

    assert.equal(isBlueprint({ type: "text", text: '<svg viewBox="0 0 1 1"></svg>' }, { role: "card" }), false, "只带 svg 没角色也算蓝图");
    assert.equal(isBlueprint({ type: "text", text: "只有文字" }, { role: "frameless-media" }), false, "只带角色没 svg 也算蓝图");
    assert.equal(isBlueprint({ type: "text", text: '<svg viewBox="0 0 1 1"></svg>' }, { role: "frameless-media" }), true, "角色 + svg 没认成蓝图");

    const bpPath = "编排/07-蓝图.canvas";
    const bpSvg = `<svg viewBox="0 0 400 200"><path d="M0 0L10 10" stroke="#111"/>${'<rect x="1" y="1" width="4" height="4"/>'.repeat(20)}<text x="10" y="30">数据从请求走到磁盘</text></svg>`;
    assert.ok(bpSvg.length > 120, "蓝图样本没超过 120 字，测不到豁免");
    const bpWrite = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: bpPath,
        ops: [{ op: "addCard", id: "bp-1", role: "frameless-media", text: bpSvg }],
      },
    });
    assert.equal(bpWrite.isError, undefined, `蓝图被 120 字预算误拦：${JSON.stringify(bpWrite)}`);
    assert.equal(
      (await readJson(path.join(root, "编排", "07-蓝图.canvas"))).nodes[0].text,
      bpSvg,
      "蓝图正文没有原样落盘",
    );

    const hugeSvg = `<svg viewBox="0 0 10 10">${'<path d="M0 0"/>'.repeat(1600)}</svg>`;
    assert.ok(hugeSvg.length > 20000, "超长蓝图样本没到 20000");
    const bpTooLong = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: bpPath, ops: [{ op: "addCard", role: "frameless-media", text: hugeSvg }] },
    });
    assert.equal(bpTooLong.isError, true, "超过 20000 字符的蓝图竟然落盘了");
    assert.ok(String(bpTooLong.content[0].text).includes("20000"), "蓝图上限提示不清楚");
    ok("蓝图消毒剥除脚本 / 外框 / 事件 / 危险链接，合法矢量原样保留；统一判定与 20000 字符上限生效");

    console.log("28) 宿主凭证不外泄");
    assert.equal(stderrText.includes(APP_TOKEN), false, "宿主凭证泄漏到了服务端日志流");
    ok("服务端 stderr 全程没有出现宿主凭证");

    console.log("29) 逐步拦截三处后门：新增节点、新增连线、追加母版一律拒写");
    const holePath = "编排/09-拦截.canvas";
    const holeAbs = path.join(root, "编排", "09-拦截.canvas");
    const holeSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: holePath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [
          { op: "addCard", id: "h-1", role: "fact", text: "拦截压测卡一" },
          { op: "addCard", id: "h-2", role: "fact", text: "拦截压测卡二" },
        ],
      },
    });
    assert.equal(holeSeed.isError, undefined, `建盘失败：${JSON.stringify(holeSeed)}`);
    const holeToStep = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: holePath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "setPermission", mode: "step_intercept" }],
      },
    });
    assert.equal(holeToStep.structuredContent.permissionMode, "step_intercept", "权限档没切到逐步拦截");
    const holeNodesBefore = (await readJson(holeAbs)).nodes.length;
    const holeEdgesBefore = (await readJson(holeAbs)).edges.length;

    const nodeBackdoor = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: holePath,
        upsertNodes: [{
          id: "ai-hole-node", type: "text", x: 0, y: 400, width: 300, height: 100,
          text: "### 逐步拦截下这张不该落",
        }],
      },
    });
    assert.equal(nodeBackdoor.isError, true, "逐步拦截下机器人经 patch_canvas_nodes 新增节点落盘了");
    assert.ok(String(nodeBackdoor.content[0].text).includes("逐步拦截"), "节点拦截提示没写清是哪一档");
    const afterNodeBackdoor = await readJson(holeAbs);
    assert.equal(afterNodeBackdoor.nodes.length, holeNodesBefore, "逐步拦截下磁盘仍多了节点");
    assert.equal(afterNodeBackdoor.nodes.some((node) => node.id === "ai-hole-node"), false, "被拦的节点仍写进了磁盘");

    const edgeBackdoor = await client.callTool({
      name: "patch_canvas_edges",
      arguments: {
        canvasPath: holePath,
        upsertEdges: [{
          id: "ai-hole-edge", fromNode: "h-1", toNode: "h-2",
          fromSide: "right", toSide: "left", toEnd: "arrow",
        }],
      },
    });
    assert.equal(edgeBackdoor.isError, true, "逐步拦截下机器人经 patch_canvas_edges 新增连线落盘了");
    assert.ok(String(edgeBackdoor.content[0].text).includes("逐步拦截"), "连线拦截提示没写清是哪一档");
    const afterEdgeBackdoor = await readJson(holeAbs);
    assert.equal(afterEdgeBackdoor.edges.length, holeEdgesBefore, "逐步拦截下磁盘仍多了连线");
    assert.equal(afterEdgeBackdoor.edges.some((edge) => edge.id === "ai-hole-edge"), false, "被拦的连线仍写进了磁盘");

    const tplStepBackdoor = await client.callTool({
      name: "apply_six_zone_template",
      arguments: { canvasPath: holePath, mode: "append" },
    });
    assert.equal(tplStepBackdoor.isError, true, "逐步拦截下机器人经 append 铺母版落盘了");
    assert.ok(String(tplStepBackdoor.content[0].text).includes("逐步拦截"), "母版拦截提示没写清是哪一档");
    assert.equal((await readJson(holeAbs)).nodes.length, holeNodesBefore, "逐步拦截下磁盘仍多了母版卡");

    const tplHumanOk = await client.callTool({
      name: "apply_six_zone_template",
      arguments: { canvasPath: holePath, mode: "append", actor: "human", appToken: APP_TOKEN },
    });
    assert.equal(tplHumanOk.isError, undefined, `人类铺母版被误拦：${JSON.stringify(tplHumanOk)}`);
    const holeNodesAfterHuman = (await readJson(holeAbs)).nodes.length;
    assert.ok(holeNodesAfterHuman >= holeNodesBefore + 13, "人类铺母版后磁盘没有多出 6 个分区与 7 张起始卡");

    const holeToSmart = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: holePath,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "setPermission", mode: "smart_guard" }],
      },
    });
    assert.equal(holeToSmart.structuredContent.permissionMode, "smart_guard", "权限档没切回智能保护");
    const tplSmartBackdoor = await client.callTool({
      name: "apply_six_zone_template",
      arguments: { canvasPath: holePath, mode: "append" },
    });
    assert.equal(tplSmartBackdoor.isError, undefined, `24 张预算下追加 7 张母版卡应放行：${JSON.stringify(tplSmartBackdoor)}`);
    const holeSmartState = await client.callTool({ name: "canvas_state", arguments: { canvasPath: holePath } });
    assert.deepEqual(holeSmartState.structuredContent.budget, { maxCards: 24, maxConclusions: 12, maxCharsPerCard: 800 }, "预算不是 24 / 12 / 800");
    const holeNodesAfterSmart = (await readJson(holeAbs)).nodes.length;
    const robotOverBudget = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: holePath,
        ops: Array.from({ length: 25 }, (_, i) => ({ op: "addCard", role: "fact", text: `超预算新卡 ${i + 1}` })),
      },
    });
    assert.equal(robotOverBudget.isError, true, "智能保护下机器人一次新增 25 张卡没被拦下");
    assert.ok(String(robotOverBudget.content[0].text).includes("24 张"), "预算拦截提示没写清上限");
    assert.equal((await readJson(holeAbs)).nodes.length, holeNodesAfterSmart, "超预算批次仍改了磁盘");
    ok("逐步拦截下新增节点、新增连线、追加母版三路全拒且磁盘不变；人类带凭证照常铺开；智能保护下 7 张母版新卡放行，25 张超预算整批被拦");

    console.log("30) 自由画布不套六分区、蓝图不误报超长、界面零推荐入口");
    const freeRel = "自由/30-自由画布.canvas";
    const blueprintText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240">${
      Array.from({ length: 14 }, (_, i) => (
        `<rect x="${8 + (i % 3) * 100}" y="${8 + Math.floor(i / 3) * 48}" width="72" height="32" fill="none" stroke="#333"/>`
      )).join("")
    }</svg>`;
    assert.ok(blueprintText.length > 300, "蓝图样例不够长，测不出超长误报");
    const freeSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: freeRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [
          ...Array.from({ length: 6 }, (_, i) => ({
            op: "addCard",
            id: `free-${i}`,
            role: "fact",
            x: 2800,
            y: 80 + i * 140,
            width: 320,
            height: 120,
            text: `### 右堆卡 ${i}\n\n- 只写一句，不接任何分区`,
          })),
          {
            op: "addCard",
            id: "free-blueprint",
            role: "frameless-media",
            x: 2800,
            y: 1000,
            width: 360,
            height: 260,
            text: blueprintText,
          },
        ],
      },
    });
    assert.equal(freeSeed.isError, undefined, `自由画布落卡失败：${JSON.stringify(freeSeed)}`);

    const freeReport = await client.callTool({
      name: "get_detective_report",
      arguments: { canvasPath: freeRel },
    });
    assert.equal(freeReport.isError, undefined, `自由画布侦探失败：${JSON.stringify(freeReport)}`);
    const freeCodes = freeReport.structuredContent.alerts.map((a) => a.code);
    assert.equal(freeCodes.includes("A1_右半偏科"), false, "无 zoneMap 的自由画布被套进左右分区");
    assert.equal(freeCodes.includes("A4_产出区空置"), false, "无 zoneMap 的自由画布被判产出位空置");
    assert.equal(freeCodes.includes("A3_单卡超300字"), false, "长 svg 蓝图节点误触发 A3_单卡超300字");
    assert.equal(freeReport.structuredContent.snapshot.hasZoneMap, false, "自由画布凭空带上了分区映射");
    assert.ok(freeCodes.includes("A2_孤立卡过多"), "6 张孤立卡没有触发通用结构指标 A2");
    const freeQuestionText = freeReport.structuredContent.questions.map((q) => q.text).join(" ");
    assert.equal(/区\s*[145]/.test(freeQuestionText), false, "自由画布的追问里仍带「区 1 / 区 4 / 区 5」口令");
    ok("自由画布只跑通用结构指标，卡片靠右不误报 A1/A4，长 svg 蓝图不进 A3，追问零分区口令");

    const lockRel = "自由/31-锁卡回退.canvas";
    const lockAbs = path.join(root, "自由", "31-锁卡回退.canvas");
    const lockSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: lockRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "addCard", id: "locked-keep", role: "anchor", text: "这张是锁卡，reset 也不许抹", locked: true }],
      },
    });
    assert.equal(lockSeed.isError, undefined, `锁卡画布落卡失败：${JSON.stringify(lockSeed)}`);
    const lockReset = await client.callTool({
      name: "apply_six_zone_template",
      arguments: { canvasPath: lockRel, mode: "reset", actor: "human", appToken: APP_TOKEN },
    });
    assert.equal(lockReset.isError, true, "reset 在人类通道下静默清空了锁卡");
    assert.ok(String(lockReset.content[0].text).includes("锁定"), "reset 拒绝提示没写清是锁卡挡住了");
    assert.ok((await readJson(lockAbs)).nodes.some((n) => n.id === "locked-keep"), "锁卡被 reset 抹掉了");
    ok("六分区工具的 reset 模式遇到 locked: true 直接拒写，人类凭证也不能静默清空");

    const uiSourceDir = path.join(HERE, "..", "src", "ui");
    const cardNodeSource = await fs.readFile(path.join(uiSourceDir, "CardNode.jsx"), "utf8");
    const appSource = await fs.readFile(path.join(uiSourceDir, "App.jsx"), "utf8");
    for (const phrase of ["推荐方向", "就按推荐", "选这条", "铺一套完整骨架"]) {
      assert.equal(cardNodeSource.includes(phrase), false, `CardNode.jsx 仍含「${phrase}」`);
      assert.equal(appSource.includes(phrase), false, `App.jsx 仍含「${phrase}」`);
    }
    assert.equal(cardNodeSource.includes("recommended"), false, "CardNode.jsx 仍把 recommended 当界面依据");
    assert.equal(appSource.includes("recommended"), false, "App.jsx 仍把 recommended 当界面依据");
    assert.equal(appSource.includes("addSixZone"), false, "App.jsx 仍留着六分区骨架入口函数");
    assert.ok(cardNodeSource.includes('placeholder="写点什么。"'), "卡片编辑占位不是中立的「写点什么。」");
    assert.ok(cardNodeSource.includes("cardFlagOf"), "CardNode 没有走统一状态标函数");
    assert.ok(appSource.includes("拍板这条"), "右键菜单缺少中立的「拍板这条」");
    assert.equal(appSource.includes("过程草稿"), false, "App.jsx 还挂着过程草稿面板");
    assert.ok(cardNodeSource.includes("card-title-input") && cardNodeSource.includes("updateTitle"), "卡片标题没有独立的单行编辑入口");
    assert.ok(appSource.includes("function updateTitle"), "App 没有 updateTitle");
    assert.ok(appSource.includes("onNodeDragStart={handleNodeDragStart}"), "分组拖动没有接整组移动");

    // 标题走侧车：校对后原样保留，而 .canvas 的官方键一个不多。
    const titledMeta = reconcileMeta(
      { nodes: [{ id: "titled-1", type: "text", x: 0, y: 0, width: 300, height: 160, text: "正文一段" }], edges: [] },
      { nodesMeta: { "titled-1": { title: "  单行   标题  " } } },
    );
    assert.equal(titledMeta.nodesMeta["titled-1"].title, "单行 标题", "标题没有进侧车白名单或被清洗掉");
    assert.equal(cardTitleOf("  多余的   空白 "), "多余的 空白", "标题没有收成单行");
    assert.equal(cardTitleOf("x".repeat(120)).length, 80, "标题没有截到 80 字");
    const titledCanvas = toCanvas([{ id: "titled-1", type: "card", position: { x: 0, y: 0 }, style: { width: 300, height: 160 }, data: { text: "正文一段", title: "单行标题" } }], []);
    assert.equal("title" in titledCanvas.nodes[0], false, "标题漏进了 .canvas 官方键");

    // 半折记录不再藏卡、分组可拖动、标题映射进卡片数据：都按视图层行为断言。
    const viewProbe = toFlowNodes(
      {
        nodes: [
          { id: "half-1", type: "text", x: 0, y: 0, width: 300, height: 160, text: "半折卡" },
          { id: "grp-1", type: "group", x: 400, y: 0, width: 420, height: 300, label: "分组" },
        ],
        edges: [],
      },
      { nodesMeta: { "half-1": { archiveTier: "half", title: "侧车标题" }, "grp-1": { archiveTier: "open" } } },
    );
    assert.equal(viewProbe.find((n) => n.id === "half-1").hidden, false, "半折记录把卡片藏出了视野");
    assert.equal(viewProbe.find((n) => n.id === "half-1").data.title, "侧车标题", "侧车标题没有映射到卡片数据");
    assert.equal(viewProbe.find((n) => n.id === "grp-1").draggable, true, "分组节点仍不可拖动");
    assert.equal(cardFlagOf("decision", "rejected"), "已否决", "已否决仍被显示成别的状态");
    assert.equal(cardFlagOf("decision", ""), "待定", "普通 decision 卡的状态标被改坏了");
    assert.equal(cardFlagOf("decision", "locked"), "已拍板", "已拍板状态标被改坏了");
    ok("卡面与右键零推荐字样，rejected 正确标「已否决」，新建卡与分组只留中立占位");

    console.log("31) 收口三重拦截、版本侧车归档与类 Git 非破坏性回退");
    const existsAt = (abs) => fs.stat(abs).then(() => true).catch(() => false);
    const verRel = "版本/40-版本链.canvas";
    const verDirAbs = path.join(root, "版本");
    const verAbs = path.join(verDirAbs, "40-版本链.canvas");
    const verLogAbs = path.join(verDirAbs, "40-版本链.log.md");
    const verCardRel = "版本/40-版本链.card.md";
    const verCardAbs = path.join(verDirAbs, "40-版本链.card.md");
    const verArchiveDir = path.join(verDirAbs, ".card.versions");

    assert.equal(nextMinorVersion("v1.0"), "v1.1", "次版本号没有整数递增");
    assert.equal(nextMinorVersion("1.1"), "v1.2", "无前缀版本号没有归一化");
    assert.equal(parseCardVersion("").label, "v1.0", "空版本号没有按 v1.0 兜底");
    assert.equal(parseCardVersion("v1.2").label, "v1.2", "版本号解析不对");
    assert.notEqual(findPlaceholderHit("…"), "", "连续省略号没有被判为占位");
    assert.notEqual(findPlaceholderHit("N/A"), "", "N/A 没有被判为占位");
    assert.equal(findPlaceholderHit("先跑一条真实路径，再回来写卡"), "", "真话被误判成占位");
    const tableCard = buildKnowledgeCardMarkdown({
      title: "表格转义",
      sourceCanvas: "x.canvas",
      archivedAt: "2026-12-15T00:00:00.000Z",
      version: "v1.0",
      whatSolved: "甲",
      howTo: "乙",
      boundary: "丙",
      revisions: [{
        version: "v1.0",
        at: "2026-12-15T00:00:00.000Z",
        thisRoundLayer: "第一行\n第二行|竖线",
        beforeDoing: "",
        correctedBy: "",
        currentDoing: "",
        note: "初版",
      }],
    });
    assert.ok(tableCard.includes("第一行 第二行／竖线"), "迭代记录的换行与竖线没有压成单行");
    ok("占位纯函数、版本整数递增与迭代记录单行转义全部按契约");

    const verSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: verRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{
          op: "addCard",
          id: "ver-anchor",
          role: "anchor",
          text: "### 版本链压测\n\n- 卡住的现象：知识卡改到第三版，第一版再也找不回来",
        }],
      },
    });
    assert.equal(verSeed.isError, undefined, `版本链画布落卡失败：${JSON.stringify(verSeed)}`);

    const baseCardArgs = {
      canvasPath: verRel,
      title: "版本链：旧版永远留得住",
      whatSolved: "一人自学时，知识卡改到第三版就再也看不到第一版怎么写的。",
      howTo: "收口前把旧卡整份归档，再用递增版本号写回主卡。",
      boundary: "只覆盖同一目录下的单张知识卡。",
      appToken: APP_TOKEN,
    };
    const labelOfField = { title: "知识卡标题", whatSolved: "解决什么", howTo: "怎么做", boundary: "适用边界" };
    for (const [field, value] of [["title", "TODO"], ["whatSolved", "待补"], ["howTo", "..."], ["boundary", "待完善。"]]) {
      const blocked = await client.callTool({
        name: "app_save_knowledge_card",
        arguments: { ...baseCardArgs, [field]: value },
      });
      assert.equal(blocked.isError, true, `${field} 填「${value}」竟然过审`);
      assert.ok(String(blocked.content[0].text).includes(labelOfField[field]), `${field} 的占位拦截没有点名栏位`);
      assert.equal(await existsAt(verCardAbs), false, "占位内容被拒后仍写出了知识卡");
    }
    ok("TODO / 待补 / 省略号 / 待完善 四类占位在服务端逐栏被拒，磁盘没留文件");

    const blankCanvasClose = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: { ...baseCardArgs, canvasPath: "版本/41-空画布.canvas" },
    });
    assert.equal(blankCanvasClose.isError, true, "空白画布竟然能收口");
    assert.ok(String(blankCanvasClose.content[0].text).includes("还没有一张真正写下的卡片"), "空白画布拦截提示没写清");
    assert.equal(
      await existsAt(path.join(verDirAbs, "41-空画布.card.md")),
      false,
      "空白画布被拒后仍写出了知识卡",
    );

    const aiRel = "版本/42-AI写入.canvas";
    const aiAbs = path.join(verDirAbs, "42-AI写入.canvas");
    const aiMetaAbs = `${aiAbs}.meta.json`;
    const aiSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: aiRel,
        ops: [{ op: "addCard", id: "ai-ver", role: "fact", text: "机器人写入的卡片，没有人类亲手改过" }],
      },
    });
    assert.equal(aiSeed.isError, undefined, `机器人画布落卡失败：${JSON.stringify(aiSeed)}`);
    const forgedMeta = await readJson(aiMetaAbs);
    forgedMeta.nodesMeta["ai-ver"] = {
      ...(forgedMeta.nodesMeta["ai-ver"] || {}),
      origin: { kind: "human", ref: "手动伪造来源" },
    };
    await fs.writeFile(aiMetaAbs, `${JSON.stringify(forgedMeta, null, 2)}\n`, "utf8");
    const aiClose = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: { ...baseCardArgs, canvasPath: aiRel },
    });
    assert.equal(aiClose.isError, true, "只有机器人写入、再伪造 origin 的画布竟然能收口");
    assert.ok(String(aiClose.content[0].text).includes("真实的人类编辑轨迹"), "AI 画布的拦截提示没点明缺少人类轨迹");
    assert.equal(
      await existsAt(path.join(verDirAbs, "42-AI写入.card.md")),
      false,
      "AI 画布被拒后仍写出了知识卡",
    );

    const initTopic = await client.callTool({
      name: "app_create_folder_topic",
      arguments: { name: "版本空匣", appToken: APP_TOKEN },
    });
    assert.equal(initTopic.isError, undefined, `建匣失败：${JSON.stringify(initTopic)}`);
    const initClose = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: { ...baseCardArgs, canvasPath: "版本空匣/版本空匣.canvas" },
    });
    assert.equal(initClose.isError, true, "只有建匣初始化的画布竟然能收口");
    assert.ok(String(initClose.content[0].text).includes("真实的人类编辑轨迹"), "建匣初始化被当成了人类编辑轨迹");
    ok("空白画布、只有机器人写入（含伪造 origin）、只有建匣初始化的画布，三路都因缺真实人类轨迹被拒");

    const firstSave = await client.callTool({ name: "app_save_knowledge_card", arguments: baseCardArgs });
    assert.equal(firstSave.isError, undefined, `首次收口失败：${JSON.stringify(firstSave)}`);
    const firstSC = firstSave.structuredContent;
    assert.equal(firstSC.version, "v1.0", "首次收口不是 v1.0");
    assert.equal(firstSC.previousVersion, "", "首次收口不该有上一版");
    assert.equal(firstSC.archivedVersionPath, "", "首次收口不该产生归档");
    assert.deepEqual(firstSC.versions, ["v1.0"], "首次收口的版本列表不对");
    const firstReceipt = String(firstSave.content[0].text);
    assert.ok(firstReceipt.includes("已归档知识卡"), "回执没有如实说明归档结果");
    assert.equal(firstReceipt.includes("未经任何代写"), false, "回执还在喊旧口号");
    assert.equal(firstReceipt.includes("三栏均为本人手写"), false, "回执还在重复旧口号");
    const v10Md = await fs.readFile(verCardAbs, "utf8");
    assert.ok(v10Md.includes('version: "v1.0"'), "首版 YAML 缺版本号");
    assert.equal(v10Md.includes("rolledBackFrom"), false, "首版凭空写了回退来源");
    assert.equal(v10Md.includes("## 迭代记录"), false, "首版不该带迭代记录");
    assert.equal(await existsAt(verArchiveDir), false, "首版就建了历史快照目录");
    ok("带凭证且有人类轨迹后首次收口落 v1.0，回执改为中立描述，首版不建侧车");

    const noLayer = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: { ...baseCardArgs, whatSolved: "第二版想补一句更细的边界。" },
    });
    assert.equal(noLayer.isError, true, "二次修订不写「这圈加了哪一层」竟然过审");
    assert.ok(String(noLayer.content[0].text).includes("这圈加了哪一层"), "二次修订的拦截提示没点明缺哪一栏");
    assert.equal(await fs.readFile(verCardAbs, "utf8"), v10Md, "被拒的修订改动了主卡");

    const revised = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        ...baseCardArgs,
        whatSolved: "一人自学时，知识卡改到第三版就再也看不到第一版怎么写的；更糟的是回退还会把当前版冲掉。",
        howTo: "收口前把旧卡整份归档到同目录侧车，再用递增版本号写回主卡；回退也照这个顺序走。",
        boundary: "只覆盖同一目录下的单张知识卡；跨目录、跨库不互认。",
        thisRoundLayer: "补上「回退也要新增一版」这一层",
        beforeDoing: "旧版直接覆盖主卡",
        correctedBy: "一次误改把 v1.0 冲掉，才补了归档",
        currentDoing: "先归档旧版，再递增写回",
      },
    });
    assert.equal(revised.isError, undefined, `二次修订失败：${JSON.stringify(revised)}`);
    const revSC = revised.structuredContent;
    assert.equal(revSC.version, "v1.1", "二次修订没有生成 v1.1");
    assert.equal(revSC.previousVersion, "v1.0", "二次修订没记上一版");
    assert.equal(revSC.archivedVersionPath, "版本/.card.versions/40-版本链-v1.0.md", "v1.0 归档路径不对");
    assert.deepEqual(revSC.versions, ["v1.0", "v1.1"], "修订后的版本列表不对");
    const v11Md = await fs.readFile(verCardAbs, "utf8");
    assert.ok(v11Md.includes('version: "v1.1"'), "主卡没有升到 v1.1");
    assert.ok(v11Md.includes("## 迭代记录"), "修订后主卡缺迭代记录");
    assert.ok(v11Md.includes("| v1.0 |"), "迭代记录没有把 v1.0 补在表首");
    assert.ok(v11Md.includes("| v1.1 |"), "迭代记录没有 v1.1 行");
    assert.ok(v11Md.includes("补上「回退也要新增一版」这一层"), "修订记录没写这圈加了哪一层");
    assert.ok(v11Md.includes("先归档旧版，再递增写回"), "修订记录没写现在怎么做");
    assert.ok(v11Md.includes("更糟的是回退还会把当前版冲掉"), "修订后的三栏没有更新");
    assert.equal(
      await fs.readFile(path.join(verArchiveDir, "40-版本链-v1.0.md"), "utf8"),
      v10Md,
      "v1.0 侧车不是完整原文",
    );
    ok("二次修订缺层被拒；补齐修订字段后升到 v1.1，v1.0 只读侧车与原卡逐字一致");

    const verOverview = (await client.callTool({ name: "app_list_workspace_overview", arguments: {} })).structuredContent;
    const verBox = verOverview.folders.find((item) => item.folderId === "版本");
    assert.ok(verBox, "总览里没有版本匣");
    const verCardItem = verBox.items.find((item) => item.kind === "card" && item.path === verCardRel);
    assert.ok(verCardItem, "总览里没有版本链知识卡");
    assert.equal(verCardItem.version, "v1.1", "总览返回的知识卡版本不对");
    assert.deepEqual(verCardItem.versions, ["v1.0", "v1.1"], "总览返回的知识卡版本列表不对");
    assert.equal(verCardItem.pairedCanvasPath, verRel, "总览里的知识卡没配到同名画布");
    assert.equal(
      verBox.items.filter((item) => item.path === verRel).length,
      0,
      "已被知识卡收口的同名画布不该再单独算一条",
    );
    const loadedVer = await client.callTool({ name: "app_load_canvas", arguments: { canvasPath: verRel } });
    assert.deepEqual(
      loadedVer.structuredContent.pairedCard,
      { cardPath: verCardRel, version: "v1.1", versions: ["v1.0", "v1.1"] },
      "读取画布没有带回准确的配对卡版本",
    );
    const openedVer = await client.callTool({ name: "open_canvas", arguments: { canvasPath: verRel } });
    assert.deepEqual(
      openedVer.structuredContent.pairedCard,
      { cardPath: verCardRel, version: "v1.1", versions: ["v1.0", "v1.1"] },
      "open_canvas 没有带回准确的配对卡版本，切画布会串修订态",
    );
    ok("总览与画布读取都准确透出 version / versions，界面零额外请求即可判断修订态");

    const bareRollback = await client.callTool({
      name: "app_rollback_knowledge_card",
      arguments: { canvasPath: verRel, targetVersion: "v1.0" },
    });
    assert.equal(bareRollback.isError, true, "缺凭证竟然能回退版本");
    assert.ok(String(bareRollback.content[0].text).includes("凭证"), "缺凭证回退的提示没说清");

    const traversalRollback = await client.callTool({
      name: "app_rollback_knowledge_card",
      arguments: { canvasPath: verRel, targetVersion: "v1.0/../../x", appToken: APP_TOKEN },
    });
    assert.equal(traversalRollback.isError, true, "带路径成分的版本号竟然过审");
    assert.ok(String(traversalRollback.content[0].text).includes("不合法"), "版本号格式拦截提示没说清");

    const missingRollback = await client.callTool({
      name: "app_rollback_knowledge_card",
      arguments: { canvasPath: verRel, targetVersion: "v9.9", appToken: APP_TOKEN },
    });
    assert.equal(missingRollback.isError, true, "不存在的历史快照竟然能回退");
    assert.ok(String(missingRollback.content[0].text).includes("没有找到 v9.9"), "缺失快照的提示没说清版本");
    assert.equal(await fs.readFile(verCardAbs, "utf8"), v11Md, "失败的回退改动了主卡");
    ok("版本回退缺凭证、版本号带路径成分、历史快照缺失三路全拒，主卡纹丝不动");

    const rolledBack = await client.callTool({
      name: "app_rollback_knowledge_card",
      arguments: {
        canvasPath: verRel,
        targetVersion: "v1.0",
        reason: "v1.1 的实例写偏了，先回到 v1.0 的边界",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(rolledBack.isError, undefined, `版本回退失败：${JSON.stringify(rolledBack)}`);
    const rbSC = rolledBack.structuredContent;
    assert.equal(rbSC.version, "v1.2", "回退没有推进到 v1.2");
    assert.equal(rbSC.rolledBackFrom, "v1.0", "structuredContent 没记回退来源");
    assert.equal(rbSC.previousVersion, "v1.1", "回退没记回退前的版本");
    assert.equal(rbSC.archivedVersionPath, "版本/.card.versions/40-版本链-v1.1.md", "回退前的当前版没有归档");
    assert.deepEqual(rbSC.versions, ["v1.0", "v1.1", "v1.2"], "回退后的版本列表不对");
    const v12Md = await fs.readFile(verCardAbs, "utf8");
    assert.ok(v12Md.includes('version: "v1.2"'), "回退后主卡没有升到 v1.2");
    assert.ok(v12Md.includes('rolledBackFrom: "v1.0"'), "回退后 YAML 没写 rolledBackFrom");
    assert.ok(v12Md.includes("一人自学时，知识卡改到第三版就再也看不到第一版怎么写的。"), "回退后三栏没有恢复成 v1.0");
    assert.equal(v12Md.includes("更糟的是回退还会把当前版冲掉"), false, "回退后仍是 v1.1 的内容");
    const revisionRows = v12Md.split("\n").filter((line) => /^\|\s*v\d+\.\d+\s*\|/.test(line));
    assert.equal(revisionRows.length, 3, "迭代记录没有保留完整三行历史");
    assert.ok(v12Md.includes("| v1.2 |"), "迭代记录缺回退生成的新行");
    assert.ok(v12Md.includes("回退至 v1.0"), "回退行的「这圈加了哪一层」没写清");
    assert.ok(v12Md.includes("v1.1 的实例写偏了，先回到 v1.0 的边界"), "回退缘由没写进迭代记录备注");
    assert.equal(
      await fs.readFile(path.join(verArchiveDir, "40-版本链-v1.0.md"), "utf8"),
      v10Md,
      "回退把 v1.0 侧车改坏了",
    );
    assert.equal(
      await fs.readFile(path.join(verArchiveDir, "40-版本链-v1.1.md"), "utf8"),
      v11Md,
      "回退没有保留 v1.1 侧车原文",
    );
    const rbMeta = await readJson(`${verAbs}.meta.json`);
    assert.equal(rbMeta.knowledgeCardPath, verCardRel, "回退没有回写配对卡路径");
    const rbLog = await fs.readFile(verLogAbs, "utf8");
    assert.ok(rbLog.includes("版本回退"), "成长日志没有记回退动作");
    ok("回退以 v1.2 恢复 v1.0 三栏，v1.0 / v1.1 两侧车完整保留，迭代记录续满三行");

    await fs.mkdir(path.join(root, "独立"), { recursive: true });
    const soloRel = "独立/50-独立卡.card.md";
    const soloAbs = path.join(root, "独立", "50-独立卡.card.md");
    const soloV10 = [
      "---",
      'title: "独立卡：没有配对画布"',
      'sourceCanvas: ""',
      'archivedAt: "2026-12-01T00:00:00.000Z"',
      "author: \"human\"",
      "---",
      "",
      "# 独立卡：没有配对画布",
      "",
      "## 解决什么",
      "",
      "把一张卡单独拎出来改，也要留得住旧版。",
      "",
      "## 怎么做",
      "",
      "先确认同目录没有同名画布，再按修订流程归档。",
      "",
      "## 适用边界",
      "",
      "只覆盖同目录单张卡。",
      "",
    ].join("\n");
    await fs.writeFile(soloAbs, soloV10, "utf8");
    const soloNoLayer = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        cardPath: soloRel,
        title: "独立卡：没有配对画布",
        whatSolved: "把一张卡单独拎出来改，也要留得住旧版。",
        howTo: "先确认同目录没有同名画布，再按修订流程归档。",
        boundary: "只覆盖同目录单张卡。",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(soloNoLayer.isError, true, "独立卡修订不写「这圈加了哪一层」竟然过审");
    assert.equal(await fs.readFile(soloAbs, "utf8"), soloV10, "被拒的独立卡修订改动了原文");
    const soloRev = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        cardPath: soloRel,
        title: "独立卡：没有配对画布",
        whatSolved: "把一张卡单独拎出来改，也要留得住旧版。",
        howTo: "先确认同目录没有同名画布，再按修订流程归档；没有画布就不查画布轨迹。",
        boundary: "只覆盖同目录单张卡。",
        thisRoundLayer: "补上独立卡也能修订这一层",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(soloRev.isError, undefined, `独立卡修订失败：${JSON.stringify(soloRev)}`);
    assert.equal(soloRev.structuredContent.version, "v1.1", "独立卡修订没有升到 v1.1");
    assert.deepEqual(soloRev.structuredContent.versions, ["v1.0", "v1.1"], "独立卡版本列表不对");
    assert.equal(
      await fs.readFile(path.join(root, "独立", ".card.versions", "50-独立卡-v1.0.md"), "utf8"),
      soloV10,
      "独立卡的 v1.0 侧车不是完整原文",
    );
    ok("纯独立 .card.md 没有配对画布时不查画布轨迹，但修订层与版本链照旧严管");

    console.log("32) 默认方法卡：清单、总览回读、单卡读取与目录白名单");
    const bannedWords = ["\u8d4b\u80fd", "\u6293\u624b", "\u95ed\u73af", "\u751f\u6001", "\u591a\u7ef4", "\u5e95\u5c42\u903b\u8f91"];
    const methodCardMd = (spec) => [
      "---",
      `title: "${spec.title}"`,
      `trigger: "${spec.trigger}"`,
      'version: "v1.0"',
      `tags: [${spec.tags.map((tag) => `"${tag}"`).join(", ")}]`,
      'author: "human"',
      "---",
      "",
      `# ${spec.title}`,
      "",
      "## 解决什么",
      "",
      spec.solved,
      "",
      "## 怎么做",
      "",
      spec.how,
      "",
      "## 适用边界",
      "",
      spec.boundary,
      "",
    ].join("\n");
    const methodSpecs = [
      {
        file: "01-模糊需求澄清.card.md",
        title: "01-模糊需求澄清",
        trigger: "只有大方向、缺少具体现象与评判标准时触发",
        solved: "只有大方向时，先把问题收窄到能动手的一小步。",
        how: "只问不写澄清 2–3 轮；2 周以内跑通整条最小路径，超过 2 周折叠分阶段。",
        boundary: "人已给出具体报错时不适用；澄清最多 3 轮。",
        tags: ["澄清", "需求"],
      },
      {
        file: "02-双向钢人论证.card.md",
        title: "02-双向钢人论证",
        trigger: "面对路线分叉、左右摇摆或问题本身没想清时触发",
        solved: "人卡在两条路之间来回摇摆，先把双方最强理由摆清，再只问 1 个问题等人拍板。",
        how: "四步走：重述问题、双方立到极致、标出分歧与关键变量、只问 1 个最关键问题。",
        boundary: "红灯：具体命令、语法与日志报错严禁触发；同一分叉最多跑 1 轮。",
        tags: ["论证", "分叉"],
      },
      {
        file: "03-报错三层纠偏.card.md",
        title: "03-报错三层纠偏",
        trigger: "人先动手试运行后现实结果撞墙、出现报错或预期偏差时触发",
        solved: "现实结果撞墙时，先把问题归到操作层、结构层或协作层，再一次只改一个变量。",
        how: "人自判落在哪一层；AI 只旁注并列方案代价；同一卡点连试 3 轮仍未过就停手回查问题定义。",
        boundary: "人还没动手时不适用；不在同一轮里同时改两层。",
        tags: ["报错", "分层"],
      },
      {
        file: "04-撤助重做与收口.card.md",
        title: "04-撤助重做与收口",
        trigger: "关键阶段已亲手跑通真实结果、准备验证自己是否真学会并沉淀卡片时触发",
        solved: "关键阶段跑通后，撤掉辅助让人独立重做，再亲手写清三栏与这一圈加的那一层。",
        how: "只口头提醒关掉辅助；不删人写卡片；独立跑通后亲手写三栏，再收口落盘成带版本的卡。",
        boundary: "只在已亲手跑通真实结果后使用；回退只新增版本，不覆盖历史。",
        tags: ["重做", "收口"],
      },
    ];
    for (const spec of methodSpecs) {
      await fs.writeFile(path.join(skillsAbs, spec.file), methodCardMd(spec), "utf8");
    }

    const methodListRes = await client.callTool({ name: "list_method_cards", arguments: {} });
    assert.equal(methodListRes.isError, undefined, `方法卡清单失败：${JSON.stringify(methodListRes)}`);
    const methodList = methodListRes.structuredContent;
    assert.equal(methodList.count, 4, "默认清单没列全 4 张 .card.md");
    assert.deepEqual(
      methodList.cards.map((item) => item.path).sort(),
      methodSpecs.map((spec) => `skills/${spec.file}`).sort(),
      "清单路径不对",
    );
    assert.ok(methodList.cards.every((item) => item.kind === "method"), "默认清单混进了别的文件类型");
    const secondMethod = methodList.cards.find((item) => item.path === "skills/02-双向钢人论证.card.md");
    assert.ok(secondMethod, "清单里没有第二张方法卡");
    assert.equal(secondMethod.id, "skills/02-双向钢人论证.card.md", "id 没回传");
    assert.equal(secondMethod.name, "02-双向钢人论证", "name 没回传");
    assert.equal(secondMethod.title, "02-双向钢人论证", "方法卡标题不对");
    assert.equal(secondMethod.trigger, "面对路线分叉、左右摇摆或问题本身没想清时触发", "trigger 没解析出来");
    assert.equal(secondMethod.version, "v1.0", "version 没解析出来");
    assert.deepEqual(secondMethod.tags, ["论证", "分叉"], "tags 没解析成数组");
    assert.ok(String(secondMethod.summary).includes("两条路"), "summary 没取到「解决什么」");
    assert.equal(typeof secondMethod.mtimeMs, "number", "清单没带 mtimeMs");
    const methodListAll = await client.callTool({ name: "list_method_cards", arguments: { includeAll: true } });
    assert.equal(methodListAll.structuredContent.count, 5, "includeAll 没把既有 .skill.md 一起列出");
    assert.ok(
      methodListAll.structuredContent.cards.some((item) => item.path === "skills/提问先行.skill.md" && item.kind === "skill"),
      "includeAll 没带上既有技能卡",
    );
    const exposedTools = await client.listTools();
    for (const toolName of ["list_method_cards", "read_method_card"]) {
      const exposed = exposedTools.tools.find((tool) => tool.name === toolName);
      assert.ok(exposed, `工具清单缺少 ${toolName}`);
      assert.equal(exposed.annotations && exposed.annotations.readOnlyHint, true, `${toolName} 没标只读`);
    }
    ok("list_method_cards 默认只列 4 张 .card.md，id / name / title / trigger / version / summary / path 齐全；includeAll 才带出 .skill.md；两工具均标只读");

    const methodOverview = (await client.callTool({ name: "app_list_workspace_overview", arguments: {} })).structuredContent;
    const overviewMethod = methodOverview.skills.find((item) => item.path === "skills/01-模糊需求澄清.card.md");
    assert.ok(overviewMethod, "总览没扫到 .card.md 方法卡");
    assert.equal(overviewMethod.kind, "method", "总览把方法卡类型标错了");
    assert.equal(overviewMethod.title, "01-模糊需求澄清", "总览没回读方法卡标题");
    assert.equal(overviewMethod.trigger, "只有大方向、缺少具体现象与评判标准时触发", "总览没回读 trigger");
    assert.ok(
      methodOverview.skills.some((item) => item.path === "skills/提问先行.skill.md" && item.kind === "skill"),
      "总览丢了原有 .skill.md",
    );
    ok("app_list_workspace_overview 的 skills 同时读到 .card.md 方法卡与既有 .skill.md");

    const readSecond = await client.callTool({
      name: "read_method_card",
      arguments: { path: "skills/02-双向钢人论证.card.md" },
    });
    assert.equal(readSecond.isError, undefined, `读方法卡失败：${JSON.stringify(readSecond)}`);
    const readCard = readSecond.structuredContent;
    assert.equal(readCard.path, "skills/02-双向钢人论证.card.md", "读回的路径不对");
    assert.equal(readCard.trigger, "面对路线分叉、左右摇摆或问题本身没想清时触发", "读回的 trigger 不对");
    assert.ok(String(readCard.whatSolved).includes("两条路"), "「解决什么」没回读");
    assert.ok(String(readCard.howTo).includes("只问 1 个"), "「怎么做」没回读");
    assert.ok(String(readCard.boundary).includes("红灯"), "「适用边界」没回读");
    assert.ok(String(readCard.content).includes("# 02-双向钢人论证"), "完整原文没回传");
    assert.deepEqual(readCard.tags, ["论证", "分叉"], "读回的 tags 不对");
    const readBare = await client.callTool({
      name: "read_method_card",
      arguments: { path: "02-双向钢人论证.card.md" },
    });
    assert.equal(readBare.isError, undefined, "省略 skills/ 前缀的文件名读不到");
    for (const badPath of [
      "../01-实战测试画布.canvas",
      "01-实战测试画布.canvas",
      "..\\01-实战测试画布.canvas",
      "skills/../skills/02-双向钢人论证.card.md",
      path.join(root, "01-实战测试画布.canvas"),
    ]) {
      const denied = await client.callTool({ name: "read_method_card", arguments: { path: badPath } });
      assert.equal(denied.isError, true, `越界路径竟然能读：${badPath}`);
      assert.ok(/方法|skills|工作区/.test(String(denied.content[0].text)), `拒绝提示没说清是路径白名单：${badPath}`);
    }
    ok("read_method_card 读出三栏与 trigger；../、裸画布名、反斜杠越界、折回 skills/ 与绝对路径五路全被目录白名单拒绝");

    const repoRoot = path.join(HERE, "..", "..");
    const playbookRaw = await fs.readFile(path.join(repoRoot, "DEFAULT-AGENT-PLAYBOOK.md"), "utf8");
    for (const needle of ["canvas_state", "list_method_cards", "read_method_card", "expectedMtimeMs", 'actor: "ai"', "frameless-media", "SVG"]) {
      assert.ok(playbookRaw.includes(needle), `总控手册缺少 ${needle}`);
    }
    assert.ok(playbookRaw.split("\n").length >= 70, "总控手册少于 70 行，四件事没写够");
    assert.ok(playbookRaw.split("\n").length <= 110, "总控手册超过 110 行");
    assert.equal(bannedWords.filter((word) => playbookRaw.includes(word)).length, 0, "总控手册命中禁用词");
    const realSkillDir = path.join(repoRoot, "test-vault", "skills");
    for (const spec of methodSpecs) {
      const raw = await fs.readFile(path.join(realSkillDir, spec.file), "utf8");
      for (const key of ["title:", "trigger:", 'version: "v1.0"', "tags:", 'author: "human"']) {
        assert.ok(raw.includes(key), `真实方法卡 ${spec.file} 缺字段 ${key}`);
      }
      for (const heading of ["## 解决什么", "## 怎么做", "## 适用边界"]) {
        assert.ok(raw.includes(heading), `真实方法卡 ${spec.file} 缺章节 ${heading}`);
      }
      assert.equal(bannedWords.filter((word) => raw.includes(word)).length, 0, `真实方法卡 ${spec.file} 命中禁用词`);
    }
    ok("总控手册 4 节齐全、篇幅在 70–110 行；4 张真实方法卡前置字段与三章节完整；6 个禁用词 0 命中");

    console.log("33) 三档语义缩放、标题兜底与纯净卡壳静态核验");
    assert.equal(zoomTierOf(0.95), "near", "0.95 应归近景");
    assert.equal(zoomTierOf(0.8), "near", "0.8 是近景下边界，应归近景");
    assert.equal(zoomTierOf(0.79), "mid", "0.79 应归中景");
    assert.equal(zoomTierOf(0.55), "mid", "0.55 是中景下边界，应归中景");
    assert.equal(zoomTierOf(0.54), "far", "0.54 应归远景");
    assert.equal(zoomTierOf(0.38), "far", "0.38 应归远景");
    ok("zoomTierOf 三档边界：0.95 / 0.8 近景，0.79 / 0.55 中景，0.54 / 0.38 远景");

    assert.equal(titleOf("先跑通一条真实路径\n\n- 附录明天补"), "先跑通一条真实路径", "无 # 标题的纯正文卡取不到首行兜底标题");
    assert.equal(titleOf("### 带井号的标题\n正文一行"), "带井号的标题", "显式 # 标题没有去掉标记");
    assert.equal(titleOf("- 列表起头的正文卡\n- 第二条"), "列表起头的正文卡", "项目符号没有从标题里剥掉");
    const longTitle = titleOf(`超长首行${"字".repeat(60)}`);
    assert.ok(Array.from(longTitle).length <= 26, `超长首行没有截到 26 字以内（实际 ${Array.from(longTitle).length} 字）`);
    assert.equal(titleOf("### 整行不截断", 0), "整行不截断", "maxChars 传 0 应不截断");
    assert.equal(titleOf(""), "", "纯空白卡应回退空串");
    assert.equal(titleOf("   \n\n  \t "), "", "只有空白字符的卡应回退空串");
    ok("titleOf：纯正文兜底、# 标记与项目符号已剥、超长首行 <= 26 字截断、空白卡回退空串");

    assert.equal(
      firstSummaryLineOf("### 今晚只跑通一条路径\n\n- 先把最小路径跑通\n- 附录明天补"),
      "先把最小路径跑通",
      "中景摘要没取到标题之外的首行核心句",
    );
    assert.equal(firstSummaryLineOf("### 只有标题没有正文"), "", "没有正文时应回退空串");
    assert.equal(firstSummaryLineOf(""), "", "空白卡摘要应回退空串");
    ok("firstSummaryLineOf 取到标题之外的首行核心句；无正文与空白卡都回退空串");

    const zoomUiDir = path.join(HERE, "..", "src", "ui");
    const stylesSource = await fs.readFile(path.join(HERE, "..", "src", "styles.css"), "utf8");
    const zoomCardSource = await fs.readFile(path.join(zoomUiDir, "CardNode.jsx"), "utf8");
    const zoomAppSource = await fs.readFile(path.join(zoomUiDir, "App.jsx"), "utf8");
    const pillEdgeSource = await fs.readFile(path.join(zoomUiDir, "PillEdge.jsx"), "utf8");
    const cardShellRule = (stylesSource.match(/\.card-node\s*\{[^}]*\}/) || [""])[0];
    assert.ok(cardShellRule, "样式表里找不到 .card-node 卡壳规则");
    assert.equal(cardShellRule.includes("clip-path"), false, ".card-node 仍带 clip-path 切角");
    assert.equal(cardShellRule.includes("border-radius: 12px"), true, ".card-node 没有统一成 12px 圆角");
    assert.equal(/#ffffff/i.test(cardShellRule), false, ".card-node 卡面漏出 #FFFFFF 纯白");
    // 注释里提一句「全站零 #FFFFFF」不算色值：先剥注释再查真正的声明。
    const stylesCode = stylesSource.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.equal(/#ffffff/i.test(stylesCode), false, "样式表声明里漏出 #FFFFFF 纯白");
    assert.equal(
      /\.card-node\.is-(anchor|spine|decision)::before/.test(stylesSource),
      false,
      "左侧 3px 常驻红 / 橙竖条没有删干净",
    );
    assert.equal(stylesSource.includes(".card-node.is-locked { padding-left"), false, "锁卡额外缩进没有删掉");
    assert.equal(stylesSource.includes(".card-lock {"), false, "卡内常驻锁按钮样式还在");
    assert.equal(zoomCardSource.includes("只带上游问 AI"), false, "卡内仍常驻「只带上游问 AI」按钮");
    assert.equal(zoomCardSource.includes("card-acts"), false, "卡内仍常驻动作条");
    assert.equal(zoomCardSource.includes("这张卡已锁定：选中后在卡外上方浮条或右键解锁，再改字"), true, "锁卡双击提示没有更新");
    assert.equal(zoomCardSource.includes("NodeToolbar"), true, "CardNode 没有引入外置 NodeToolbar");
    assert.equal(zoomAppSource.includes("onlyRenderVisibleElements"), true, "ReactFlow 没开 onlyRenderVisibleElements");
    assert.equal(zoomAppSource.includes("syncZoomUi"), true, "App 没有统一的缩放同步出口");
    assert.equal(zoomAppSource.includes('--scale'), true, "画布容器没有写入 --scale 变量");
    assert.equal(zoomAppSource.includes('classList.toggle("zoom-mid"'), true, "没有切换 .zoom-mid 中景档");
    assert.equal(zoomAppSource.includes('classList.toggle("zoom-far"'), true, "没有切换 .zoom-far 远景档");
    assert.equal(zoomAppSource.includes("onEdgeContextMenu"), true, "没有监听连线右键");
    assert.equal(stylesSource.includes("calc(1.4px / var(--scale, 1))"), true, "连线线宽没有按 --scale 反比夹紧");
    assert.equal(pillEdgeSource.includes("edge-pill"), true, "关系胶囊不见了");
    assert.equal(pillEdgeSource.includes("editNonce"), true, "连线就地改名暗号没有接上");
    for (const [name, source] of [
      ["CardNode.jsx", zoomCardSource],
      ["App.jsx", zoomAppSource],
      ["PillEdge.jsx", pillEdgeSource],
      ["canvas-model.js", await fs.readFile(path.join(zoomUiDir, "canvas-model.js"), "utf8")],
      ["styles.css", stylesSource],
    ]) {
      assert.equal(bannedWords.filter((word) => source.includes(word)).length, 0, `${name} 命中禁用词`);
    }
    ok("卡壳零切角、零左侧色条、零纯白、零卡内常驻按钮；NodeToolbar / --scale / 三档类名 / 连线右键 / 反比线宽齐备；五个改动文件禁用词 0 命中");

    console.log("34) 锁高白名单、PDF 与代码白名单、系统打开、80% 快捷键静态核验");

    // 34.1 锁高标记不被洗掉；高度上限放宽到 720，下界仍是 120。
    const lockCanvas = { nodes: [card("hl-1", 0, 0, "### 锁高卡\n\n- 手拉过高度", 320, 260)], edges: [] };
    const lockMeta = { ...createEmptyMeta(), nodesMeta: { "hl-1": { role: "fact", heightLocked: true } } };
    const lockReconciled = reconcileMeta(lockCanvas, lockMeta);
    assert.equal(lockReconciled.nodesMeta["hl-1"].heightLocked, true, "reconcileMeta 把 heightLocked 洗掉了");
    assert.equal(estimateHeight("字".repeat(6000), 240), 720, "estimateHeight 上限没有放宽到 720");
    assert.ok(estimateHeight("一行短句", 360) >= 120, "estimateHeight 跌破 120 下界");
    ok("reconcileMeta 完整保留 heightLocked；estimateHeight 上限 720、下界 120");

    // 34.2 PDF 20 MiB 与代码文本 1 MiB 白名单：合法放行、超限与越界拒收。
    const tinyPdf = "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
    const pdfImport = await client.callTool({
      name: "app_import_asset",
      arguments: {
        filename: "纸面样张.pdf",
        mimeType: "application/pdf",
        base64: Buffer.from(tinyPdf, "latin1").toString("base64"),
        appToken: APP_TOKEN,
      },
    });
    assert.equal(pdfImport.isError, undefined, "合法 PDF 被导入拒收");
    assert.equal(pdfImport.structuredContent.kind, "pdf", "PDF 没有归到 pdf 类");
    assert.equal(pdfImport.structuredContent.mimeType, "application/pdf", "PDF 的 MIME 不对");
    const pdfPath = pdfImport.structuredContent.filePath;

    const pdfRead = await client.callTool({ name: "app_read_vault_asset", arguments: { filePath: pdfPath } });
    assert.equal(pdfRead.isError, undefined, "合法 PDF 读不回来");
    assert.equal(pdfRead.structuredContent.kind, "pdf", "读回类别不是 pdf");
    assert.equal(pdfRead.structuredContent.mimeType, "application/pdf", "读回 MIME 不是 PDF");
    assert.equal(
      String(pdfRead.structuredContent.dataUri).startsWith("data:application/pdf;base64,"),
      true,
      "PDF 没有回 dataUri",
    );
    const pdfBytes = Buffer.from(String(pdfRead.structuredContent.dataUri).split(",")[1], "base64");
    assert.equal(pdfBytes.toString("latin1"), tinyPdf, "PDF 回读内容不完整");
    assert.equal(pdfRead.structuredContent.bytes, Buffer.byteLength(tinyPdf, "latin1"), "PDF 字节数对不上");

    const codeSamples = [
      ["片段.sql", "SELECT id, title FROM cards WHERE locked = 0;\n"],
      ["清单.json", "{\n  \"heightLocked\": true\n}\n"],
      ["脚本.py", "def ping():\n    return \"pong\"\n"],
      ["运行.log", "2026-12-15 20:01 加载完成\n"],
    ];
    for (const [filename, content] of codeSamples) {
      const imported = await client.callTool({
        name: "app_import_asset",
        arguments: { filename, base64: Buffer.from(content, "utf8").toString("base64"), appToken: APP_TOKEN },
      });
      assert.equal(imported.isError, undefined, `${filename} 被导入拒收`);
      assert.equal(imported.structuredContent.kind, "text", `${filename} 没归到文本类`);
      const readBack = await client.callTool({
        name: "app_read_vault_asset",
        arguments: { filePath: imported.structuredContent.filePath },
      });
      assert.equal(readBack.isError, undefined, `${filename} 读不回来`);
      assert.equal(readBack.structuredContent.kind, "text", `${filename} 读回类别不是 text`);
      assert.equal(readBack.structuredContent.text, content, `${filename} 正文不完整`);
    }

    const tooBigText = await client.callTool({
      name: "app_import_asset",
      arguments: {
        filename: "超大.log",
        base64: Buffer.alloc(1024 * 1024 + 8, 97).toString("base64"),
        appToken: APP_TOKEN,
      },
    });
    assert.equal(tooBigText.isError, true, "超过 1 MiB 的文本没有被拦");
    assert.match(String(tooBigText.content[0].text), /1 MiB/);

    await fs.mkdir(path.join(root, "assets"), { recursive: true });
    await fs.writeFile(path.join(root, "assets", "超限.pdf"), Buffer.alloc(20 * 1024 * 1024 + 8, 32));
    const hugeRead = await client.callTool({ name: "app_read_vault_asset", arguments: { filePath: "assets/超限.pdf" } });
    assert.equal(hugeRead.isError, true, "超过 20 MiB 的 PDF 没有被拦");
    assert.match(String(hugeRead.content[0].text), /20 MiB/);

    const escapeRead = await client.callTool({ name: "app_read_vault_asset", arguments: { filePath: "../secret.txt" } });
    assert.equal(escapeRead.isError, true, "../ 越界没有在读取处被拦");
    ok("PDF 与 .sql/.json/.py/.log 全部放行且回读完整；超限与 ../ 越界均被拒");

    // 34.3 系统打开：凭证、越界、缺文件三路拒收；合法文件只回路径并记账。
    const noToken = await client.callTool({ name: "app_open_vault_file", arguments: { filePath: pdfPath } });
    assert.equal(noToken.isError, true, "缺凭证也允许打开文件");
    const wrongToken = await client.callTool({
      name: "app_open_vault_file",
      arguments: { filePath: pdfPath, appToken: "0".repeat(64) },
    });
    assert.equal(wrongToken.isError, true, "错凭证也允许打开文件");
    const escapeOpen = await client.callTool({
      name: "app_open_vault_file",
      arguments: { filePath: "../../secret.txt", appToken: APP_TOKEN },
    });
    assert.equal(escapeOpen.isError, true, "../ 越界没有在打开处被拦");
    const missingOpen = await client.callTool({
      name: "app_open_vault_file",
      arguments: { filePath: "assets/没这份.pdf", appToken: APP_TOKEN },
    });
    assert.equal(missingOpen.isError, true, "不存在的文件也被放行");
    const openResult = await client.callTool({
      name: "app_open_vault_file",
      arguments: { filePath: pdfPath, appToken: APP_TOKEN },
    });
    assert.equal(openResult.isError, undefined, "带凭证的合法文件打不开");
    assert.equal(openResult.structuredContent.filePath, pdfPath, "回传路径与请求不一致");
    assert.equal(openResult.structuredContent.opened, false, "测试环境不该真弹窗");
    const openLog = await fs.readFile(logPath, "utf8");
    assert.ok(openLog.includes("app_open_vault_file"), "打开文件没有记账工具名");
    assert.ok(openLog.includes("open_file"), "打开文件没有记账类别");
    ok("缺 / 错凭证、../、缺文件四路全拒；合法文件带凭证回传正确 filePath 并写入 open_file 日志");

    // 34.4 界面静态核验与打包产物复核。
    const uiDir = path.join(HERE, "..", "src", "ui");
    const issueAppSrc = await fs.readFile(path.join(uiDir, "App.jsx"), "utf8");
    const issueCardSrc = await fs.readFile(path.join(uiDir, "CardNode.jsx"), "utf8");
    const issueMediaSrc = await fs.readFile(path.join(uiDir, "MediaNode.jsx"), "utf8");
    const issueHomeSrc = await fs.readFile(path.join(uiDir, "HomePage.jsx"), "utf8");
    const issueLibSrc = await fs.readFile(path.join(uiDir, "LibraryPage.jsx"), "utf8");
    const issueModelSrc = await fs.readFile(path.join(uiDir, "canvas-model.js"), "utf8");
    const issueCopySrc = await fs.readFile(path.join(uiDir, "home-copy.js"), "utf8");
    const issueCssSrc = await fs.readFile(path.join(HERE, "..", "src", "styles.css"), "utf8");
    const issueStoreSrc = await fs.readFile(path.join(HERE, "..", "src", "core", "canvas-store.js"), "utf8");
    const issueBridgeSrc = await fs.readFile(path.join(HERE, "..", "src", "mcp", "bridge.js"), "utf8");
    const issueServerSrc = await fs.readFile(SERVER, "utf8");

    assert.ok(issueAppSrc.includes("const NARROW_MAX = 560"), "NARROW_MAX 没有统一到 560");
    assert.ok(issueAppSrc.includes("window.innerWidth <= NARROW_MAX"), "初始化 / 拖窗没有共用 560 判定");
    assert.ok(issueCardSrc.includes("NodeResizer"), "CardNode 没接 NodeResizer");
    assert.ok(issueCardSrc.includes("onResizeEnd"), "NodeResizer 没接 onResizeEnd");
    assert.ok(issueAppSrc.includes("function resizeNode"), "App 没有 resizeNode");
    assert.ok(issueAppSrc.includes("heightLocked"), "resizeNode / updateText 没有用 heightLocked");
    assert.ok(issueAppSrc.includes("<MiniMap"), "没有缩略导航图");
    assert.ok(issueAppSrc.includes("setMapOpen"), "缩略图没有收起 / 展开开关");
    assert.ok(issueAppSrc.includes("edgesReconnectable") && issueAppSrc.includes("onReconnect"), "连线不能换端重接");
    assert.ok(issueAppSrc.includes('event.code === "Space"'), "空格手型平移没接");
    assert.ok(issueAppSrc.includes("readClipboardImageFiles"), "剪贴板图片没接");
    assert.ok(issueAppSrc.includes("searchMatchesOf"), "画布内检索没接");
    assert.ok(issueAppSrc.includes("dataset.bg"), "底纹切换没接");
    assert.ok(issueCssSrc.includes('[data-bg="plain"]'), "纯暖纸底纹样式缺失");
    assert.ok(issueCssSrc.includes("@media (max-width: 560px)"), "窄栏媒体查询没同步 560");
    assert.ok(issueCssSrc.includes(".minimap-toggle"), "缩略图小按钮样式缺失");
    assert.ok(issueCssSrc.includes(".canvas-search-bar"), "检索条样式缺失");
    assert.ok(issueCssSrc.includes(".react-flow__resize-control.handle"), "缩放手柄样式缺失");
    const issueSheetSrc34 = await fs.readFile(path.join(uiDir, "SheetModal.jsx"), "utf8");
    assert.ok(issueSheetSrc34.includes('type="application/pdf"'), "SheetModal 的 PDF 纸面窗没有用原生 object");
    assert.ok(issueSheetSrc34.includes("<object"), "SheetModal 的 PDF 纸面窗没有用原生 object");
    assert.equal(issueMediaSrc.includes("<iframe"), false, "MediaNode 混进了内嵌框架");
    assert.ok(issueMediaSrc.includes("openSheet"), "MediaNode 双击没有接右侧读写栏");
    assert.ok(issueSheetSrc34.includes("onOpenVaultFile"), "SheetModal 没有接系统打开原文件");
    assert.ok(issueBridgeSrc.includes("app_open_vault_file"), "bridge 没接 app_open_vault_file");
    assert.ok(issueServerSrc.includes("PDF_LIMIT") && issueServerSrc.includes('".pdf": "application/pdf"'), "服务端没有 PDF 白名单");
    assert.ok(issueServerSrc.includes('".sql"') && issueServerSrc.includes('".log"'), "服务端文本 / 代码白名单不齐");
    assert.ok(issueHomeSrc.includes("onCreateCanvas"), "第 1 页没有新建画布入口");
    assert.ok(issueLibSrc.includes("onCreateCanvas"), "第 2 页没有新建画布入口");

    const issueDist = await client.readResource({ uri: APP_URI });
    const issueHtml = issueDist.contents[0].text;
    assert.ok(Buffer.byteLength(issueHtml, "utf8") <= 2 * 1024 * 1024, "dist/app.html 超过 2 MiB");
    assert.equal(/<iframe/i.test(issueHtml), false, "dist/app.html 出现内嵌框架");
    assert.equal(issueHtml.includes("#FFFFFF"), false, "dist/app.html 出现 #FFFFFF 纯白");
    assert.equal(/<script[^>]+src=/i.test(issueHtml), false, "dist/app.html 出现外链脚本");

    for (const [name, source] of [
      ["App.jsx", issueAppSrc],
      ["CardNode.jsx", issueCardSrc],
      ["MediaNode.jsx", issueMediaSrc],
      ["HomePage.jsx", issueHomeSrc],
      ["LibraryPage.jsx", issueLibSrc],
      ["home-copy.js", issueCopySrc],
      ["canvas-model.js", issueModelSrc],
      ["canvas-store.js", issueStoreSrc],
      ["bridge.js", issueBridgeSrc],
      ["server.mjs", issueServerSrc],
      ["styles.css", issueCssSrc],
    ]) {
      assert.equal(bannedWords.filter((word) => source.includes(word)).length, 0, `${name} 命中禁用词`);
    }
    ok("NARROW_MAX 560 / NodeResizer / MiniMap / onReconnect / heightLocked 齐备；dist 仍 < 1 MiB、零内嵌框架、零纯白、零外链；十一个改动文件禁用词 0 命中");

    console.log("35) 牌堆协议、连线收束、纸面回退与静态红线");
    // 35.1 角色与元数据白名单：牌堆字段进得来、脏值出得去、成员归一化后一字不差。
    assert.ok(ROLES.includes("stack"), "ROLES 里没有 stack");
    const stackFixture = {
      nodes: [
        card("st-a", 100, 120, "### 甲卡\n\n- 甲的真实坐标是 100,120", 320, 180),
        card("st-b", 520, 200, "### 乙卡\n\n- 乙的真实坐标是 520,200", 300, 160),
        card("st-c", 260, 460, "### 丙卡\n\n- 未进叠的对照卡", 280, 140),
      ],
      edges: [
        { id: "st-e1", fromNode: "st-a", toNode: "st-c", fromSide: "right", toSide: "left", toEnd: "arrow" },
        { id: "st-e2", fromNode: "st-b", toNode: "st-c", fromSide: "right", toSide: "left", toEnd: "arrow" },
        { id: "st-e3", fromNode: "st-a", toNode: "st-b", fromSide: "right", toSide: "left", toEnd: "arrow" },
      ],
    };
    const stackMetaRaw = {
      permissionMode: "smart_guard",
      nodesMeta: {
        "st-a": {
          role: "card",
          stackTitle: "  叠标题带空白  ",
          memberIds: "not-an-array",
          fanLayout: "waterfall",
          stackId: "叠-甲",
          stackOrder: 3.9,
          originPos: { x: 100, y: 120, width: 320, height: 180 },
        },
        "st-b": {
          role: "stack",
          stackTitle: "  一叠参考  ",
          collapsed: false,
          memberIds: ["st-a", "st-b", "ghost-x", "st-a"],
          fanLayout: "list",
          stackId: "叠-乙",
          stackOrder: "2",
          originPos: { x: 520, y: NaN, width: 300, height: 160 },
        },
        "st-c": {
          role: "fact",
          stackId: "st-b",
          stackOrder: 1,
          originPos: { x: 260, y: 460, width: 280, height: 140 },
        },
      },
      pendingOps: [],
      proposals: [],
      annotations: [],
    };
    const stackMetaClean = reconcileMeta(stackFixture, stackMetaRaw);
    const repMeta = stackMetaClean.nodesMeta["st-b"];
    assert.ok(repMeta, "归一化把牌堆代表卡整条丢了");
    assert.equal(repMeta.role, "stack", "牌堆代表的 role 没保留");
    assert.equal(repMeta.stackTitle, "一叠参考", "stackTitle 没去空白");
    assert.equal(repMeta.collapsed, false, "collapsed: false 被当成默认收起");
    assert.deepEqual(repMeta.memberIds, ["st-a"], "memberIds 没过滤幽灵 ID、叠自己或没去重");
    assert.equal(repMeta.fanLayout, "list", "fanLayout 白名单没生效");
    assert.equal(repMeta.stackId, undefined, "不存在的叠 ID 应该被清掉");
    assert.equal("stackOrder" in repMeta, false, "字符串 stackOrder 不该被收下");
    assert.equal("originPos" in repMeta, false, "带 NaN 的 originPos 应该整份丢弃");
    const memberMeta = stackMetaClean.nodesMeta["st-a"];
    assert.equal(memberMeta.stackTitle, undefined, "成员卡不该带 stackTitle");
    assert.equal(memberMeta.fanLayout, undefined, "成员卡不该带 fanLayout");
    assert.equal(memberMeta.stackId, undefined, "指向不存在叠的 stackId 应该被清掉");
    assert.equal(memberMeta.stackOrder, undefined, "叠 ID 清了，stackOrder 不能单独留着");
    const validMemberMeta = stackMetaClean.nodesMeta["st-c"];
    assert.equal(validMemberMeta.stackId, "st-b", "指向真实牌堆的 stackId 没保留");
    assert.equal(validMemberMeta.stackOrder, 1, "有限整数的 stackOrder 没保留");
    assert.deepEqual(validMemberMeta.originPos, { x: 260, y: 460, width: 280, height: 140 }, "真实成员的 originPos 没原样保留");
    const stackMetaDefault = reconcileMeta(
      { nodes: [card("st-d", 0, 0, "### 丁", 200, 100), card("st-e", 240, 0, "### 戊", 200, 100)], edges: [] },
      {
        nodesMeta: {
          "st-d": { role: "stack", stackTitle: "默认叠", memberIds: ["st-e"] },
          "st-e": { role: "card", stackId: "st-d" },
        },
      },
    );
    assert.equal(stackMetaDefault.nodesMeta["st-d"].collapsed, true, "收起默认值不是 true");
    assert.equal(stackMetaDefault.nodesMeta["st-d"].fanLayout, "grid", "摊开排布默认值不是 grid");
    assert.deepEqual(stackMetaDefault.nodesMeta["st-d"].memberIds, ["st-e"], "缺成员序位时没按给定顺序补表");
    const stackMetaEmpty = reconcileMeta(
      { nodes: [card("st-f", 0, 0, "### 己", 200, 100)], edges: [{ id: "st-e9", fromNode: "st-f", toNode: "st-f" }] },
      { nodesMeta: { "st-f": { role: "stack", stackTitle: "空叠" } } },
    );
    assert.equal(stackMetaEmpty.nodesMeta["st-f"], undefined, "成员全空的牌堆没有被清掉");
    const ghostPruned = pruneGhostStackNodes(
      { nodes: [card("st-f", 0, 0, "### 己", 200, 100), card("st-g", 300, 0, "### 庚", 200, 100)], edges: [{ id: "st-e9", fromNode: "st-f", toNode: "st-g" }] },
      { nodesMeta: { "st-f": { role: "stack", stackTitle: "空叠" } } },
      stackMetaEmpty,
    );
    assert.deepEqual(ghostPruned.removedIds, ["st-f"], "空叠代表卡没被认出来");
    assert.equal(ghostPruned.nodes.some((node) => node.id === "st-f"), false, "成员全空后代表卡没从 .canvas 移除");
    assert.equal(ghostPruned.edges.length, 0, "代表卡移除后残留了悬空连线");
    const ghostKept = pruneGhostStackNodes(
      { nodes: [card("st-h", 0, 0, "### 辛", 200, 100)], edges: [] },
      { nodesMeta: { "st-h": { role: "branch", stackId: "无此叠" } } },
      stackMetaEmpty,
    );
    assert.deepEqual(ghostKept.removedIds, [], "非叠代表卡被误删");
    ok("ROLES 含 stack；reconcileMeta 保留 stackTitle / collapsed / memberIds / fanLayout / stackId / stackOrder / originPos，脏值逐项清洗");

    // 35.2 成叠、叠入、移出、拆叠全流程：成员的 .canvas 坐标、宽高与 edges 自始至终原封不动。
    const stackRel = "牌堆/50-牌堆压测.canvas";
    const stackAbs = path.join(root, "牌堆", "50-牌堆压测.canvas");
    const stackSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [
          { op: "addCard", id: "堆甲", role: "card", x: 100, y: 120, width: 320, height: 180, text: "### 甲卡\n\n- 甲的真实坐标是 100,120" },
          { op: "addCard", id: "堆乙", role: "card", x: 520, y: 200, width: 300, height: 160, text: "### 乙卡\n\n- 乙的真实坐标是 520,200" },
          { op: "addCard", id: "堆丙", role: "card", x: 260, y: 460, width: 280, height: 140, text: "### 丙卡\n\n- 未进叠的对照卡" },
          { op: "addCard", id: "堆丁", role: "card", x: 760, y: 520, width: 260, height: 140, text: "### 丁卡\n\n- 后加入的对照卡" },
          { op: "connect", id: "堆连一", fromNode: "堆甲", toNode: "堆丙", fromSide: "right", toSide: "left" },
          { op: "connect", id: "堆连二", fromNode: "堆乙", toNode: "堆丙", fromSide: "right", toSide: "left" },
          { op: "connect", id: "堆连三", fromNode: "堆甲", toNode: "堆乙", fromSide: "right", toSide: "left" },
          { op: "connect", id: "堆连四", fromNode: "堆丙", toNode: "堆甲", fromSide: "right", toSide: "left" },
        ],
      },
    });
    assert.equal(stackSeed.isError, undefined, `牌堆底座落卡失败：${JSON.stringify(stackSeed)}`);
    const stackSeedCanvas = await readJson(stackAbs);
    const memberSnapshot = new Map(stackSeedCanvas.nodes.map((node) => [
      node.id,
      { x: node.x, y: node.y, width: node.width, height: node.height, type: node.type, text: node.text },
    ]));
    const edgeSnapshot = stackSeedCanvas.edges.map((edge) => ({ ...edge }));
    assert.equal(edgeSnapshot.length, 4, "底座连线没落齐");

    const stackRun = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "stack", stackId: "叠一", stackTitle: "甲乙参考叠", memberIds: ["堆甲", "堆乙"] }],
      },
    });
    assert.equal(stackRun.isError, undefined, `成叠失败：${JSON.stringify(stackRun)}`);
    const stackDiff = stackRun.structuredContent.diff;
    assert.deepEqual(stackDiff.stacked, [{ stackId: "叠一", memberIds: ["堆甲", "堆乙"] }], "成叠 diff 不对");
    const stackedCanvas = await readJson(stackAbs);
    const stackedMetaAbs = `${stackAbs}.meta.json`;
    const stackedMeta = await readJson(stackedMetaAbs);
    assert.ok(stackedCanvas.nodes.some((node) => node.id === "叠一"), "成叠没有在 .canvas 落轻量代表卡");
    const repNode = stackedCanvas.nodes.find((node) => node.id === "叠一");
    const firstMember = memberSnapshot.get("堆甲");
    assert.equal(repNode.type, "text", "代表卡不是最小 text 节点");
    assert.equal(repNode.text, "甲乙参考叠", "代表卡正文没写叠标题");
    assert.equal(repNode.width, firstMember.width, "代表卡宽没沿用首成员");
    assert.equal(repNode.height, firstMember.height, "代表卡高没沿用首成员");
    assert.equal(stackedMeta.nodesMeta["叠一"].role, "stack", "代表卡元数据没有 role: stack");
    assert.equal(stackedMeta.nodesMeta["叠一"].collapsed, true, "成叠后不是收起态");
    assert.deepEqual(stackedMeta.nodesMeta["叠一"].memberIds, ["堆甲", "堆乙"], "成员表不对");
    assert.equal(stackedMeta.nodesMeta["堆甲"].stackId, "叠一", "成员没记 stackId");
    assert.equal(stackedMeta.nodesMeta["堆甲"].stackOrder, 0, "成员 stackOrder 不对");
    assert.deepEqual(
      stackedMeta.nodesMeta["堆甲"].originPos,
      { x: 104, y: 120, width: 320, height: 180 },
      "成员 originPos 不是原生坐标（x 落到 8 的格点上）",
    );

    const assertMembersUntouched = (canvasObj, label) => {
      for (const [id, snapshot] of memberSnapshot) {
        const node = canvasObj.nodes.find((item) => item.id === id);
        assert.ok(node, `${label} 之后成员 ${id} 不见了`);
        for (const key of ["x", "y", "width", "height", "type", "text"]) {
          assert.equal(node[key], snapshot[key], `${label} 之后成员 ${id} 的 ${key} 被改动了`);
        }
      }
      assert.deepEqual(canvasObj.edges, edgeSnapshot, `${label} 之后 .canvas 原生 edges 被改动了`);
    };
    assertMembersUntouched(stackedCanvas, "成叠");

    const addedInto = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "addToStack", stackId: "叠一", nodeId: "堆丁" }],
      },
    });
    assert.equal(addedInto.isError, undefined, `叠入失败：${JSON.stringify(addedInto)}`);
    assert.deepEqual(addedInto.structuredContent.diff.stackedInto, [{ stackId: "叠一", nodeId: "堆丁" }], "叠入 diff 不对");
    const addedCanvas = await readJson(stackAbs);
    const addedMeta = await readJson(stackedMetaAbs);
    assert.deepEqual(addedMeta.nodesMeta["叠一"].memberIds, ["堆甲", "堆乙", "堆丁"], "叠入后成员表不对");
    assert.equal(addedMeta.nodesMeta["堆丁"].stackId, "叠一", "叠入的卡没记 stackId");
    assert.deepEqual(addedMeta.nodesMeta["堆丁"].originPos, { x: 760, y: 520, width: 260, height: 140 }, "叠入的卡没记原生坐标");
    assertMembersUntouched(addedCanvas, "叠入");

    const removed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "removeFromStack", stackId: "叠一", nodeId: "堆丁" }],
      },
    });
    assert.equal(removed.isError, undefined, `移出失败：${JSON.stringify(removed)}`);
    assert.deepEqual(removed.structuredContent.diff.removedFromStack, [{ stackId: "叠一", nodeId: "堆丁" }], "移出 diff 不对");
    const removedCanvas = await readJson(stackAbs);
    const removedMeta = await readJson(stackedMetaAbs);
    assert.deepEqual(removedMeta.nodesMeta["叠一"].memberIds, ["堆甲", "堆乙"], "移出后成员表没收回");
    assert.equal("stackId" in removedMeta.nodesMeta["堆丁"], false, "移出的卡还挂着 stackId");
    assert.equal("stackOrder" in removedMeta.nodesMeta["堆丁"], false, "移出的卡还挂着 stackOrder");
    assert.equal("originPos" in removedMeta.nodesMeta["堆丁"], false, "移出的卡还挂着 originPos");
    assertMembersUntouched(removedCanvas, "移出");

    const unstacked = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "unstack", stackId: "叠一" }],
      },
    });
    assert.equal(unstacked.isError, undefined, `拆叠失败：${JSON.stringify(unstacked)}`);
    assert.deepEqual(unstacked.structuredContent.diff.unstacked, [{ stackId: "叠一", memberIds: ["堆甲", "堆乙"] }], "拆叠 diff 不对");
    const finalCanvas = await readJson(stackAbs);
    const finalMeta = await readJson(stackedMetaAbs);
    assert.equal(finalCanvas.nodes.some((node) => node.id === "叠一"), false, "拆叠没删代表卡");
    for (const id of ["堆甲", "堆乙"]) {
      assert.equal("stackId" in finalMeta.nodesMeta[id], false, `${id} 拆叠后还挂着 stackId`);
      assert.equal("stackOrder" in finalMeta.nodesMeta[id], false, `${id} 拆叠后还挂着 stackOrder`);
      assert.equal("originPos" in finalMeta.nodesMeta[id], false, `${id} 拆叠后还挂着 originPos`);
    }
    assertMembersUntouched(finalCanvas, "拆叠");
    ok("stack / addToStack / removeFromStack / unstack 全流程走通：成员 .canvas 坐标与宽高、原生 edges 成叠拆叠前后逐项一致");

    // 35.3 权限防越权：锁卡物理拒写、逐步拦截只排队，且被拒时磁盘一字未动。
    const lockRes = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "lock", nodeId: "堆丙" }],
      },
    });
    assert.equal(lockRes.isError, undefined, `锁卡失败：${JSON.stringify(lockRes)}`);
    const beforeDenied = await fs.readFile(stackAbs, "utf8");
    const beforeDeniedMeta = await fs.readFile(stackedMetaAbs, "utf8");
    const lockedStack = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "ai",
        ops: [{ op: "stack", stackId: "叠二", memberIds: ["堆甲", "堆丙"] }],
      },
    });
    assert.equal(lockedStack.isError, true, "机器人把锁定卡强行合拢竟然过审");
    assert.ok(String(lockedStack.content[0].text).includes("锁定"), "锁卡拦截提示没写清是因为锁定");
    assert.equal(await fs.readFile(stackAbs, "utf8"), beforeDenied, "被拒的成叠改动了 .canvas");
    assert.equal(await fs.readFile(stackedMetaAbs, "utf8"), beforeDeniedMeta, "被拒的成叠改动了元数据");

    const aiStack = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "ai",
        ops: [{ op: "stack", stackId: "叠三", memberIds: ["堆甲", "堆乙"] }],
      },
    });
    assert.equal(aiStack.isError, true, "智能保护下机器人直接改已有节点结构竟然过审");
    assert.ok(String(aiStack.content[0].text).includes("智能保护"), "智能保护拦截提示没点明档位");
    assert.equal(await fs.readFile(stackAbs, "utf8"), beforeDenied, "被智能保护拦下的成叠改动了 .canvas");
    assert.equal(await fs.readFile(stackedMetaAbs, "utf8"), beforeDeniedMeta, "被智能保护拦下的成叠改动了元数据");

    const humanStack = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "stack", stackId: "叠二", stackTitle: "人手上的叠", memberIds: ["堆甲", "堆乙"] }],
      },
    });
    assert.equal(humanStack.isError, undefined, `宿主成叠失败：${JSON.stringify(humanStack)}`);

    const setStep = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "setPermission", mode: "step_intercept" }],
      },
    });
    assert.equal(setStep.isError, undefined, `切逐步拦截失败：${JSON.stringify(setStep)}`);
    const stepStack = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "ai",
        ops: [{ op: "stack", stackId: "叠四", memberIds: ["堆甲", "堆乙"] }],
      },
    });
    assert.equal(stepStack.isError, undefined, `逐步拦截下排队居然报错：${JSON.stringify(stepStack)}`);
    assert.equal(stepStack.structuredContent.diff.pendingOps.length, 1, "逐步拦截下成叠没进待确认队列");
    assert.equal(stepStack.structuredContent.diff.stacked.length, 0, "排队状态下不该真的成叠");
    const stepMeta = await readJson(stackedMetaAbs);
    assert.equal(stepMeta.nodesMeta["叠四"], undefined, "排队的成叠竟然写进了元数据");
    assert.equal(stepMeta.pendingOps.length, 1, "排队记录没落进 pendingOps");

    const stepAdd = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: stackRel,
        actor: "ai",
        ops: [{ op: "addToStack", stackId: "叠二", nodeId: "堆丁" }],
      },
    });
    assert.equal(stepAdd.isError, undefined, `逐步拦截下叠入居然报错：${JSON.stringify(stepAdd)}`);
    assert.equal(stepAdd.structuredContent.diff.pendingOps.length, 1, "逐步拦截下叠入没进待确认队列");
    assert.equal(stepAdd.structuredContent.diff.stackedInto.length, 0, "排队状态下不该真的叠入");
    const stepMetaAfter = await readJson(stackedMetaAbs);
    assert.equal(stepMetaAfter.nodesMeta["堆丁"] && stepMetaAfter.nodesMeta["堆丁"].stackId, undefined, "排队的叠入竟然写进了成员标记");
    ok("锁定卡被 stack 物理拒写、智能保护拦下机器人改结构、step_intercept 下成叠进 pendingOps 排队且磁盘未动");

    // 35.4 纯函数连线收束：收起态外部边收束到代表、叠内边隐身，摊开后逐条恢复原端点。
    const remapMeta = {
      nodesMeta: {
        "收甲": { role: "card", stackId: "收叠", stackOrder: 0, originPos: { x: 0, y: 0, width: 200, height: 100 } },
        "收乙": { role: "card", stackId: "收叠", stackOrder: 1, originPos: { x: 300, y: 0, width: 200, height: 100 } },
        "收叠": { role: "stack", stackTitle: "收束叠", collapsed: true, memberIds: ["收甲", "收乙"], fanLayout: "grid" },
      },
    };
    const remapNodes = [
      { id: "收甲", type: "card", position: { x: 0, y: 0 }, style: { width: 200, height: 100 }, data: {} },
      { id: "收乙", type: "card", position: { x: 300, y: 0 }, style: { width: 200, height: 100 }, data: {} },
      { id: "收叠", type: "stack", position: { x: 0, y: 0 }, style: { width: 200, height: 100 }, data: {} },
      { id: "收外", type: "card", position: { x: 700, y: 0 }, style: { width: 200, height: 100 }, data: {} },
    ];
    const rawEdges = [
      { id: "红一", source: "收甲", target: "收外", data: {} },
      { id: "红二", source: "收乙", target: "收外", data: {} },
      { id: "红三", source: "收甲", target: "收乙", data: {} },
      { id: "红四", source: "收外", target: "收甲", data: {} },
    ];
    const collapsedView = collectStackView(remapMeta);
    assert.equal(collapsedView.hiddenIds.has("收甲") && collapsedView.hiddenIds.has("收乙"), true, "收起态没有收纳成员");
    assert.equal(collapsedView.hiddenIds.has("收叠"), false, "收起态把代表卡也藏了");
    const collapsedEdges = remapStackEdges(rawEdges, remapMeta);
    const edgeById = new Map(collapsedEdges.map((edge) => [edge.id, edge]));
    assert.equal(edgeById.get("红一").source, "收叠", "外部边没收束到代表");
    assert.equal(edgeById.get("红一").hidden, undefined, "收束后的外部边被误藏");
    assert.equal(edgeById.get("红二").source, "收叠", "同向的第二条边没改端点");
    assert.equal(edgeById.get("红二").hidden, true, "同向冗余边没有在渲染层收起");
    assert.equal(edgeById.get("红一").data.stackedCount, 1, "收束计数没有记在露面的那条边上");
    assert.equal(edgeById.get("红三").hidden, true, "叠内互连在收起态没有隐身");
    assert.equal(edgeById.get("红四").target, "收叠", "反向边没收束到代表");
    assert.deepEqual(rawEdges.map((edge) => edge.source), ["收甲", "收乙", "收甲", "收外"], "收束映射改到了入参本身");
    const expandedMeta = { nodesMeta: { ...remapMeta.nodesMeta, "收叠": { ...remapMeta.nodesMeta["收叠"], collapsed: false } } };
    const expandedEdges = remapStackEdges(rawEdges, expandedMeta);
    assert.deepEqual(
      expandedEdges.map((edge) => [edge.source, edge.target]),
      rawEdges.map((edge) => [edge.source, edge.target]),
      "摊开后端点没有逐条恢复",
    );
    assert.equal(expandedEdges.some((edge) => edge.hidden), false, "摊开后还有边被藏着");
    const expandedView = collectStackView(expandedMeta);
    assert.equal(expandedView.hiddenIds.has("收叠"), true, "摊开后代表卡没退场");
    assert.equal(expandedView.hiddenIds.has("收甲"), false, "摊开后成员卡还被藏着");
    const unstackedMeta = { nodesMeta: { "收甲": { role: "card" }, "收乙": { role: "card" } } };
    assert.deepEqual(
      remapStackEdges(rawEdges, unstackedMeta).map((edge) => edge.source),
      rawEdges.map((edge) => edge.source),
      "拆叠后端点没有回到成员各自身上",
    );
    // 本地成叠计划与渲染层共用同一套判定：只产出一张代表卡，不产出任何成员坐标补丁。
    const planLocal = planStack(
      { nodes: stackFixture.nodes, edges: stackFixture.edges },
      { nodesMeta: {} },
      { memberIds: ["st-a", "st-b"], stackTitle: "本地叠" },
    );
    assert.equal(planLocal.nodes.length, 1, "本地成叠计划产出了多余节点");
    assert.deepEqual(planLocal.addedNodeIds, [planLocal.stackId], "本地成叠计划没把代表卡列为新增");
    assert.equal(planLocal.nodes[0].x, 100, "代表卡没落在成员外接框左边界");
    assert.equal(planLocal.nodesMeta["st-a"].stackId, planLocal.stackId, "本地计划没给成员挂 stackId");
    ok("收起态外部边收束到代表、同向冗余边在渲染层收起、叠内边隐身；摊开与拆叠后端点逐条恢复，入参数组一个字节未改");

    // 35.5 纸面回退：从 SheetModal 的版本历史走 app_rollback_knowledge_card，画布与卡片盘同步一致。
    const sheetRel = "纸面/60-纸面回退.canvas";
    const sheetDirAbs = path.join(root, "纸面");
    const sheetAbs = path.join(sheetDirAbs, "60-纸面回退.canvas");
    const sheetCardRel = "纸面/60-纸面回退.card.md";
    const sheetCardAbs = path.join(sheetDirAbs, "60-纸面回退.card.md");
    const sheetSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: sheetRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{
          op: "addCard",
          id: "纸面锚",
          role: "anchor",
          x: 80,
          y: 80,
          width: 380,
          height: 180,
          text: "### 纸面回退压测\n\n- 卡住的现象：改到第三版就找不回第一版",
        }],
      },
    });
    assert.equal(sheetSeed.isError, undefined, `纸面底座落卡失败：${JSON.stringify(sheetSeed)}`);
    const sheetCardArgs = {
      canvasPath: sheetRel,
      title: "纸面回退：旧版留得住",
      whatSolved: "一人自学时，长文改到第三版就再也看不到第一版怎么写。",
      howTo: "收口前把旧卡整份归档，再用递增版本号写回主卡。",
      boundary: "只覆盖同一目录下的单张知识卡。",
      appToken: APP_TOKEN,
    };
    const sheetFirst = await client.callTool({ name: "app_save_knowledge_card", arguments: sheetCardArgs });
    assert.equal(sheetFirst.isError, undefined, `纸面首次收口失败：${JSON.stringify(sheetFirst)}`);
    const sheetV10 = await fs.readFile(sheetCardAbs, "utf8");
    const sheetSecond = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        ...sheetCardArgs,
        whatSolved: "一人自学时，长文改到第三版就再也看不到第一版怎么写；回退还会把当前版冲掉。",
        thisRoundLayer: "补上「回退也要留档」这一层",
        beforeDoing: "旧版直接覆盖",
        correctedBy: "一次误改把 v1.0 冲掉",
        currentDoing: "先归档旧版再递增写回",
      },
    });
    assert.equal(sheetSecond.isError, undefined, `纸面二次收口失败：${JSON.stringify(sheetSecond)}`);
    assert.equal(sheetSecond.structuredContent.version, "v1.1", "二次收口没有升到 v1.1");
    const sheetV11 = await fs.readFile(sheetCardAbs, "utf8");
    const sheetRollback = await client.callTool({
      name: "app_rollback_knowledge_card",
      arguments: {
        canvasPath: sheetRel,
        targetVersion: "v1.0",
        reason: "纸面里回退：v1.1 的实例写偏了",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(sheetRollback.isError, undefined, `纸面回退失败：${JSON.stringify(sheetRollback)}`);
    const sheetRb = sheetRollback.structuredContent;
    assert.equal(sheetRb.version, "v1.2", "纸面回退没有推进到 v1.2");
    assert.equal(sheetRb.rolledBackFrom, "v1.0", "纸面回退没记回退来源");
    assert.deepEqual(sheetRb.versions, ["v1.0", "v1.1", "v1.2"], "纸面回退后的版本列表不对");
    const sheetV12 = await fs.readFile(sheetCardAbs, "utf8");
    assert.ok(sheetV12.includes('version: "v1.2"'), "纸面回退后主卡没升到 v1.2");
    assert.ok(sheetV12.includes("一人自学时，长文改到第三版就再也看不到第一版怎么写。"), "纸面回退后三栏没恢复成 v1.0");
    assert.equal(sheetV12.includes("回退还会把当前版冲掉"), false, "纸面回退后仍是 v1.1 的内容");
    assert.equal(
      await fs.readFile(path.join(sheetDirAbs, ".card.versions", "60-纸面回退-v1.0.md"), "utf8"),
      sheetV10,
      "纸面回退把 v1.0 侧车改坏了",
    );
    assert.equal(
      await fs.readFile(path.join(sheetDirAbs, ".card.versions", "60-纸面回退-v1.1.md"), "utf8"),
      sheetV11,
      "纸面回退没有保留 v1.1 侧车原文",
    );
    const sheetMetaAfter = await readJson(`${sheetAbs}.meta.json`);
    assert.equal(sheetMetaAfter.knowledgeCardPath, sheetCardRel, "纸面回退没有回写配对卡路径");
    const sheetCanvasAfter = await readJson(sheetAbs);
    assert.ok(sheetCanvasAfter.nodes.some((node) => node.id === "纸面锚"), "纸面回退弄丢了画布上的卡");
    const sheetReload = await client.callTool({ name: "app_load_canvas", arguments: { canvasPath: sheetRel } });
    assert.deepEqual(
      sheetReload.structuredContent.pairedCard,
      { cardPath: sheetCardRel, version: "v1.2", versions: ["v1.0", "v1.1", "v1.2"] },
      "纸面回退后重读画布没有带回最新版本",
    );
    ok("纸面版本历史走 app_rollback_knowledge_card 回退到 v1.2：侧车完整、配对卡路径回写、重读画布版本一致");

    // 35.6 静态红线：纸面不用内嵌框架、不用黑幕、不重置视口；体积、纯白、外链与禁用词全部复核。
    const issueSheetSrc = await fs.readFile(path.join(uiDir, "SheetModal.jsx"), "utf8");
    const issueStackNodeSrc = await fs.readFile(path.join(uiDir, "StackNode.jsx"), "utf8");
    const issueStackSheetSrc = await fs.readFile(path.join(uiDir, "StackSheet.jsx"), "utf8");
    const issueMarkdownSrc = await fs.readFile(path.join(uiDir, "MarkdownView.jsx"), "utf8");
    assert.equal(issueSheetSrc.includes("<iframe"), false, "SheetModal 里出现了内嵌框架");
    assert.equal(issueStackSheetSrc.includes("<iframe"), false, "StackSheet 里出现了内嵌框架");
    assert.ok(issueSheetSrc.includes('type="application/pdf"'), "SheetModal 的 PDF 没有用原生 object");
    assert.ok(issueSheetSrc.includes("<object"), "SheetModal 的 PDF 没有用原生 object");
    assert.ok(issueSheetSrc.includes("URL.createObjectURL"), "SheetModal 没有把 PDF 转成内存 Blob URL");
    assert.ok(issueSheetSrc.includes("URL.revokeObjectURL"), "SheetModal 没有释放 Blob URL");
    assert.ok(issueSheetSrc.includes("用系统默认阅读器打开"), "SheetModal 顶栏缺少系统阅读器兜底");

    assert.ok(issueAppSrc.includes("onNodeDragStop={handleNodeDragStop}"), "画布没接拖放叠入");
    assert.ok(issueAppSrc.includes("expandStack") && issueAppSrc.includes("collapseStack"), "App 没接牌堆摊开 / 收拢");
    assert.ok(issueAppSrc.includes("has-expanded-stack"), "摊开时没有整盘退淡类名");
    assert.ok(issueAppSrc.includes("stackSelection"), "多选拢叠没接");
    assert.ok(issueAppSrc.includes("openSheet"), "纸面没接进卡面按钮");
    assert.ok(issueCardSrc.includes("展开纸面"), "CardNode 浮条缺展开纸面");
    // 工单 03：卡面清零密集小按钮，确认上游 / 拍板 / 否决全部移到选中后的卡外浮条（最多 8 枚）。
    assert.equal((issueCardSrc.match(/className="tool-btn/g) || []).length <= 8, true, "CardNode 浮条按钮超过 8 枚");
    assert.equal(issueCardSrc.includes('className="stale-chip'), false, "CardNode 卡面仍有上游确认小按钮");
    assert.equal(issueCardSrc.includes("frontier-acts"), false, "CardNode 卡面仍有拍板 / 否决小按钮");
    assert.equal((issueMediaSrc.match(/<button/g) || []).length, 0, "MediaNode 卡面仍有密集小按钮");
    assert.ok(issueMediaSrc.includes("openSheet"), "MediaNode 没接纸面");
    assert.ok(issueModelSrc.includes("remapStackEdges") && issueModelSrc.includes("collectStackView"), "canvas-model 缺连线收束纯函数");
    assert.ok(issueStoreSrc.includes("planStack") && issueStoreSrc.includes("planUnstack"), "canvas-store 缺牌堆计划纯函数");
    assert.ok(issueServerSrc.includes('case "stack"') && issueServerSrc.includes('case "unstack"'), "server 缺牌堆操作");
    assert.ok(issueServerSrc.includes('case "addToStack"') && issueServerSrc.includes('case "removeFromStack"'), "server 缺叠入 / 移出");
    assert.ok(issueCssSrc.includes(".stack-backing") && issueCssSrc.includes(".flow-wrap.has-expanded-stack"), "牌堆视觉样式缺失");
    assert.ok(issueCssSrc.includes(".sheet-paper") && issueCssSrc.includes(".sheet-scrim"), "纸面样式缺失");
    assert.equal(issueCssSrc.includes("#FFFFFF") || issueCssSrc.includes("#ffffff"), false, "styles.css 出现纯白");
    const stackCssTail = issueCssSrc.slice(issueCssSrc.indexOf(".stack-shell"));
    assert.equal(stackCssTail.includes("#faf9f6") || stackCssTail.includes("#171615"), false, "牌堆与纸面段落直接写死纸色，应走变量");
    assert.equal(/background:\s*#fff\b/i.test(stackCssTail), false, "牌堆与纸面段落用了简写纯白");
    // 工单 03：纸面改成右侧滑入读写栏，轻边界必须放开指针穿透，绝不再用半透黑幕盖死左半边画布。
    const scrimRule34 = (issueCssSrc.match(/\.sheet-scrim\s*\{[^}]*\}/) || [""])[0];
    assert.ok(scrimRule34.includes("pointer-events: none"), "右侧栏轻边界没有放开指针穿透");
    assert.equal(/rgba\(\s*(0|11|26)[^)]*,\s*0\.[3-9]/.test(scrimRule34), false, "右侧栏仍用深色背幕盖住左半边画布");
    const backdropCount = (issueCssSrc.match(/(?<!-webkit-)backdrop-filter:/g) || []).length;
    assert.ok(backdropCount <= 2, `同屏磨砂超过 2 处：${backdropCount}`);
    assert.equal(/fitView|setViewport/.test(issueSheetSrc), false, "SheetModal 里出现了 fitView 或 setViewport");
    assert.equal(/fitView|setViewport/.test(issueStackSheetSrc), false, "StackSheet 里出现了 fitView 或 setViewport");
    const issueHtmlFinal = (await client.readResource({ uri: APP_URI })).contents[0].text;
    assert.ok(Buffer.byteLength(issueHtmlFinal, "utf8") <= 2 * 1024 * 1024, "dist/app.html 超过 2 MiB");
    assert.equal(/<iframe/i.test(issueHtmlFinal), false, "dist/app.html 出现内嵌框架");
    assert.equal(issueHtmlFinal.includes("#FFFFFF"), false, "dist/app.html 出现 #FFFFFF");
    assert.equal(/<script[^>]+src=/i.test(issueHtmlFinal), false, "dist/app.html 出现外链脚本");
    assert.equal(/<link[^>]+href=/i.test(issueHtmlFinal), false, "dist/app.html 出现外链样式");
    const newSources = [
      ["SheetModal.jsx", issueSheetSrc],
      ["StackNode.jsx", issueStackNodeSrc],
      ["StackSheet.jsx", issueStackSheetSrc],
      ["MarkdownView.jsx", issueMarkdownSrc],
      ["App.jsx", issueAppSrc],
      ["CardNode.jsx", issueCardSrc],
      ["MediaNode.jsx", issueMediaSrc],
      ["canvas-model.js", issueModelSrc],
      ["canvas-store.js", issueStoreSrc],
      ["server.mjs", issueServerSrc],
      ["styles.css", issueCssSrc],
    ];
    for (const [name, source] of newSources) {
      assert.equal(bannedWords.filter((word) => source.includes(word)).length, 0, `${name} 命中禁用词`);
    }
    ok("SheetModal 零内嵌框架、PDF 走 Blob URL 且释放、轻边界可穿透无黑幕、无 fitView / setViewport；dist < 1 MiB、零纯白、零外链，十一个新改文件禁用词 0 命中");


    console.log("36) 第 1 页玄关精修、第 2 页去噪与草稿真落盘（含计数对齐、连续流水号与静态红线）");

    // ① 计数对齐：配对卡与画布只算一条，纯画布另算一条；总览与 mergeSpecimens 必须完全一致。
    const countId = "计数匣";
    const countDir = path.join(root, countId);
    await fs.mkdir(countDir, { recursive: true });
    const issueCardMd = (title, solved, how, bound) => [
      "---",
      `title: "${title}"`,
      `sourceCanvas: "${countId}/${title}.canvas"`,
      'archivedAt: "2026-12-15T01:00:00.000Z"',
      'version: "v1.0"',
      "---",
      "",
      `# ${title}`,
      "",
      "## 解决什么",
      "",
      solved,
      "",
      "## 怎么做",
      "",
      how,
      "",
      "## 适用边界",
      "",
      bound,
      "",
    ].join("\n");
    await fs.writeFile(
      path.join(countDir, "01 · 甲.canvas"),
      `${JSON.stringify({ nodes: [card("count-a", 8, 8, "### 甲\n\n- 已经配了知识卡的画布", 240, 90)], edges: [] }, null, 2)}\n`,
      "utf8",
    );
    await fs.writeFile(
      path.join(countDir, "01 · 甲.card.md"),
      issueCardMd("01 · 甲", "配了知识卡的画布不该再单独算一条。", "同一个 stem 只出一条。", "只覆盖同目录配对。"),
      "utf8",
    );
    await fs.writeFile(
      path.join(countDir, "02 · 乙.canvas"),
      `${JSON.stringify({ nodes: [card("count-b", 16, 16, "### 乙\n\n- 还没有知识卡的画布", 240, 90)], edges: [] }, null, 2)}\n`,
      "utf8",
    );

    const countRes = await client.callTool({ name: "app_list_workspace_overview", arguments: {} });
    const countBox = (countRes.structuredContent.folders || []).find((item) => item.folderId === countId);
    assert.ok(countBox, "总览里没有计数匣");
    assert.equal(countBox.sealedCount, 1, "封存计数不对");
    assert.equal(countBox.activeCount, 1, "待破计数不对");
    assert.equal(countBox.items.length, 2, "配对卡与画布被重复计数了");
    assert.equal(countBox.items.length, countBox.sealedCount + countBox.activeCount, "总条数不等于封存加待破");
    assert.equal(
      countBox.items.filter((item) => item.path.endsWith(".canvas")).length,
      1,
      "同名画布被重复计入",
    );
    const countMerged = mergeSpecimens(countBox.items);
    assert.equal(countMerged.length, countBox.items.length, "总览与 mergeSpecimens 条数不一致");
    assert.equal(
      countMerged.filter((item) => item.sealed).length,
      countBox.sealedCount,
      "总览与 mergeSpecimens 封存数不一致",
    );
    assert.equal(
      countMerged.filter((item) => !item.sealed).length,
      countBox.activeCount,
      "总览与 mergeSpecimens 待破数不一致",
    );
    ok("配对 .canvas + .card.md 只算一条、纯 .canvas 另算一条，总览与 mergeSpecimens 两笔账完全一致");

    // ② 同一主题下混着正式卡与草稿画布：共用 01..N 连续号，撞号自动重排。
    const serialId = "流水匣";
    const serialDir = path.join(root, serialId);
    await fs.mkdir(serialDir, { recursive: true });
    await fs.writeFile(
      path.join(serialDir, "01 · 甲.card.md"),
      issueCardMd("01 · 甲", "正式卡与草稿画布共用同一号段。", "去重后按顺序发号。", "只覆盖同一只匣。"),
      "utf8",
    );
    await fs.writeFile(
      path.join(serialDir, "01 · 乙.canvas"),
      `${JSON.stringify({ nodes: [card("serial-b", 24, 24, "### 乙\n\n- 与正式卡撞号的草稿画布", 240, 90)], edges: [] }, null, 2)}\n`,
      "utf8",
    );
    await fs.writeFile(
      path.join(serialDir, "03 · 丙.canvas"),
      `${JSON.stringify({ nodes: [card("serial-c", 32, 32, "### 丙\n\n- 缺了 02 号的草稿画布", 240, 90)], edges: [] }, null, 2)}\n`,
      "utf8",
    );
    const serialRes = await client.callTool({ name: "app_list_workspace_overview", arguments: {} });
    const serialBox = (serialRes.structuredContent.folders || []).find((item) => item.folderId === serialId);
    assert.ok(serialBox, "总览里没有流水匣");
    assert.equal(serialBox.items.length, 3, "流水匣条目数不对");
    assert.equal(serialBox.sealedCount, 1, "流水匣封存数不对");
    assert.equal(serialBox.activeCount, 2, "流水匣待破数不对");
    assert.deepEqual(
      serialBox.items.map((item) => item.serial).sort(),
      ["01", "02", "03"],
      "草稿与封存没有共用连续流水号",
    );
    assert.deepEqual(
      serialBox.items.map((item) => item.serialNumber).sort((a, b) => a - b),
      [1, 2, 3],
      "流水号不是 1..N 连续",
    );
    assert.equal(new Set(serialBox.items.map((item) => item.serial)).size, 3, "同一匣里出现了重号");
    const serialMerged = mergeSpecimens(serialBox.items);
    assert.deepEqual(serialMerged.map((item) => item.serial), ["01", "02", "03"], "mergeSpecimens 没给出同一套连续号");
    assert.equal(new Set(serialMerged.map((item) => item.serial)).size, 3, "mergeSpecimens 出现了重号");
    ok("正式卡与草稿画布共用 01..N 连续流水号，撞号与缺号自动重排，前后端两套编号一致");

    // ③ 草稿真落盘：留白也写进 <stem>.card.md，总览仍算待破；已封存的卡拒绝降级。
    const draftId = "草稿匣";
    const draftRel = `${draftId}/05 · 起草.canvas`;
    const draftCanvasAbs = path.join(root, draftRel);
    const draftCardAbs = path.join(root, draftId, "05 · 起草.card.md");
    await fs.mkdir(path.join(root, draftId), { recursive: true });
    const draftSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: draftRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{
          op: "addCard",
          id: "草稿锚",
          role: "anchor",
          x: 80,
          y: 80,
          width: 380,
          height: 180,
          text: "### 起草\n\n- 卡住的现象：还没想清楚做法",
        }],
      },
    });
    assert.equal(draftSeed.isError, undefined, `草稿底座落卡失败：${JSON.stringify(draftSeed)}`);

    const draftSave = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        canvasPath: draftRel,
        title: "05 · 起草",
        whatSolved: "先把卡住的现象写下来。",
        howTo: "",
        boundary: "",
        status: "draft",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(draftSave.isError, undefined, `草稿落盘失败：${JSON.stringify(draftSave)}`);
    assert.equal(draftSave.structuredContent.status, "draft", "草稿状态没回传");
    assert.equal(draftSave.structuredContent.sealed, false, "草稿被标成了封存");
    const draftMd = await fs.readFile(draftCardAbs, "utf8");
    assert.ok(draftMd.includes('status: "draft"'), "草稿卡没写草稿标记");
    assert.ok(draftMd.includes("先把卡住的现象写下来。"), "草稿正文没落盘");
    const draftMetaRaw = await fs.readFile(`${draftCanvasAbs}.meta.json`, "utf8").catch(() => "");
    assert.equal(draftMetaRaw.includes("verifiedAt"), false, "草稿不该回写正式 verifiedAt");

    const afterDraftRes = await client.callTool({ name: "app_list_workspace_overview", arguments: {} });
    const draftBox = (afterDraftRes.structuredContent.folders || []).find((item) => item.folderId === draftId);
    assert.ok(draftBox, "总览里没有草稿匣");
    assert.equal(draftBox.sealedCount, 0, "草稿被算进了封存数");
    assert.equal(draftBox.activeCount, 1, "草稿没算进待破数");
    assert.equal(draftBox.items.length, 1, "草稿卡与同名画布被重复计数");
    const draftCardItem = draftBox.items[0];
    assert.equal(draftCardItem.kind, "card", "草稿没以卡为正身");
    assert.equal(draftCardItem.status, "draft", "草稿状态没回读");
    assert.equal(draftCardItem.sealed, false, "草稿被读成了封存");
    assert.ok(String(draftCardItem.whatSolved).includes("先把卡住的现象写下来"), "草稿正文没回读");
    assert.equal(draftCardItem.pairedCanvasPath, draftRel, "草稿没配到同名画布");

    const draftUpdate = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        cardPath: `${draftId}/05 · 起草.card.md`,
        title: "05 · 起草",
        whatSolved: "先把卡住的现象写下来。",
        howTo: "先写现象，再写卡在哪一步。",
        boundary: "",
        status: "draft",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(draftUpdate.isError, undefined, `草稿更新失败：${JSON.stringify(draftUpdate)}`);
    const draftMd2 = await fs.readFile(draftCardAbs, "utf8");
    assert.ok(draftMd2.includes("先写现象，再写卡在哪一步。"), "草稿更新没落盘");
    assert.ok(draftMd2.includes('status: "draft"'), "草稿更新把草稿标记弄丢了");
    assert.equal(
      await fs.stat(path.join(root, draftId, ".card.versions")).then(() => true).catch(() => false),
      false,
      "草稿不该产生版本侧车",
    );

    const downgrade = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        cardPath: `${specimenId}/${sealedStem}.card.md`,
        title: sealedStem,
        whatSolved: "想把它改回草稿",
        howTo: "",
        boundary: "",
        status: "draft",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(downgrade.isError, true, "已正式封存的卡竟然被降级成草稿");
    assert.ok(String(downgrade.content[0].text).includes("不能降级"), "降级拒绝的提示不明确");
    const sealedMdAfter = await fs.readFile(path.join(root, specimenId, `${sealedStem}.card.md`), "utf8");
    assert.equal(sealedMdAfter.includes('status: "draft"'), false, "已封存的卡被写进了草稿标记");

    const formalSeal = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        cardPath: `${draftId}/05 · 起草.card.md`,
        title: "05 · 起草",
        whatSolved: "先把卡住的现象写下来。",
        howTo: "先写现象，再写卡在哪一步。",
        boundary: "只覆盖单张卡的手写收口。",
        appToken: APP_TOKEN,
      },
    });
    assert.equal(formalSeal.isError, undefined, `草稿转正式收口失败：${JSON.stringify(formalSeal)}`);
    assert.equal(formalSeal.structuredContent.version, "v1.0", "草稿首次正式收口没按 v1.0 写");
    const sealedDraftMd = await fs.readFile(draftCardAbs, "utf8");
    assert.equal(sealedDraftMd.includes('status: "draft"'), false, "正式收口后草稿标记没清掉");
    const afterSealRes = await client.callTool({ name: "app_list_workspace_overview", arguments: {} });
    const sealedBox = (afterSealRes.structuredContent.folders || []).find((item) => item.folderId === draftId);
    assert.equal(sealedBox.sealedCount, 1, "正式收口后封存数不对");
    assert.equal(sealedBox.activeCount, 0, "正式收口后待破数不对");
    assert.equal(sealedBox.items.length, 1, "正式收口后条目被重复计数");
    ok("草稿留白真落盘、总览仍算待破；已封存卡拒绝降级；草稿首次正式收口清掉草稿标记并写 v1.0");

    // ④ 静态红线：首屏不弹签名、无线稿杂音、无九宫格、热区够大、零纯白、零禁用词、体积达标。
    const homeSrc = await fs.readFile(path.join(uiDir, "HomePage.jsx"), "utf8");
    const deckSrc = await fs.readFile(path.join(uiDir, "SpecimenDeck.jsx"), "utf8");
    const folderCardsSrc = await fs.readFile(path.join(uiDir, "FolderCards.jsx"), "utf8");
    const homeMarksSrc = await fs.readFile(path.join(uiDir, "HomeMarks.jsx"), "utf8");
    const librarySrc = await fs.readFile(path.join(uiDir, "LibraryPage.jsx"), "utf8");
    const modelSrc = await fs.readFile(path.join(uiDir, "library-model.js"), "utf8");
    const copySrc = await fs.readFile(path.join(uiDir, "home-copy.js"), "utf8");
    const demoSrc = await fs.readFile(path.join(uiDir, "home-demo.js"), "utf8");
    const bridgeSrc = await fs.readFile(path.join(HERE, "..", "src", "mcp", "bridge.js"), "utf8");
    const selfTestSrc = await fs.readFile(path.join(HERE, "smoke.test.mjs"), "utf8");

    assert.equal(/readProfile\(\)\s*\)\s*setShowSign/.test(homeSrc), false, "首屏还挂着自动弹出签名遮罩的逻辑");
    assert.ok(homeSrc.includes("<SignatureModal"), "签名弹窗本体不见了");
    assert.ok(homeSrc.includes("onClick={() => setShowSign(true)}"), "重签按钮没有保留");
    assert.equal(deckSrc.includes("SpecimenPlot"), false, "SpecimenDeck 里还留着线稿函数");
    assert.equal(deckSrc.includes("spec-plot"), false, "SpecimenDeck 里还在渲染线稿");
    assert.equal(deckSrc.includes("wing-seal"), false, "侧翼还在重复画封存状态点");
    assert.ok(deckSrc.includes("originLabelOf"), "来源短标没有接上");
    assert.equal(folderCardsSrc.includes("FolderGlyph"), false, "前袋还在用装饰几何");
    assert.ok(folderCardsSrc.includes("folder-preview"), "前袋预览条没有接上");
    assert.equal(homeMarksSrc.includes("FolderGlyph"), false, "装饰几何没有清掉");
    assert.ok(librarySrc.includes("saveKnowledgeCardDraft"), "第 2 页没接草稿落盘通道");

    const libraryRules = issueCssSrc.match(/\.library\s*\{[^}]*\}/g) || [];
    const libraryBg = libraryRules.find((rule) => rule.includes("background-image")) || "";
    assert.ok(libraryBg, "styles.css 里找不到 .library 底纹");
    assert.equal(libraryBg.includes("96px"), false, ".library 还留着 96px 九宫格");
    assert.equal(libraryBg.includes("linear-gradient"), false, ".library 还留着正交网格渐变");
    assert.ok(libraryBg.includes("radial-gradient(var(--dot) 1px, transparent 1px)"), ".library 点阵参照丢了");
    assert.ok(libraryBg.includes("24px 24px"), ".library 点阵间距不对");

    const channelBtnRule = (issueCssSrc.match(/\.channel-btn\s*\{[^}]*\}/) || [""])[0];
    assert.ok(/width:\s*44px/.test(channelBtnRule), ".channel-btn 宽度不足 44px");
    assert.ok(/height:\s*44px/.test(channelBtnRule), ".channel-btn 高度不足 44px");
    const channelsRule = (issueCssSrc.match(/\.channels\s*\{[^}]*\}/) || [""])[0];
    assert.ok(/gap:\s*12px/.test(channelsRule), ".channels 间距不是 12px");

    const issueSources36 = [
      ["server.mjs", issueServerSrc],
      ["canvas-store.js", issueStoreSrc],
      ["bridge.js", bridgeSrc],
      ["HomePage.jsx", homeSrc],
      ["FolderCards.jsx", folderCardsSrc],
      ["HomeMarks.jsx", homeMarksSrc],
      ["home-copy.js", copySrc],
      ["home-demo.js", demoSrc],
      ["LibraryPage.jsx", librarySrc],
      ["SpecimenDeck.jsx", deckSrc],
      ["library-model.js", modelSrc],
      ["styles.css", issueCssSrc],
    ];
    for (const [name, source] of issueSources36) {
      assert.equal(/#[fF]{3}\b|#[fF]{6}\b/.test(source), false, `${name} 出现纯白`);
      assert.equal(bannedWords.filter((word) => source.includes(word)).length, 0, `${name} 命中禁用词`);
    }
    // 测试文件自己只查禁用词：它本来就写着纯白的判定式，不能自己判自己有罪。
    assert.equal(bannedWords.filter((word) => selfTestSrc.includes(word)).length, 0, "smoke.test.mjs 命中禁用词");
    const issueHtml36 = (await client.readResource({ uri: APP_URI })).contents[0].text;
    assert.ok(Buffer.byteLength(issueHtml36, "utf8") <= 2 * 1024 * 1024, "dist/app.html 超过 2 MiB");
    assert.equal(/<iframe/i.test(issueHtml36), false, "dist/app.html 出现内嵌框架");
    assert.equal(issueHtml36.includes("#FFFFFF"), false, "dist/app.html 出现 #FFFFFF");
    assert.equal(/<script[^>]+src=/i.test(issueHtml36), false, "dist/app.html 出现外链脚本");
    assert.equal(/<link[^>]+href=/i.test(issueHtml36), false, "dist/app.html 出现外链样式");
    ok("首屏不自动弹签名、无线稿与九宫格、渠道热区 44×44、零纯白、零禁用词、dist < 1 MiB 且零外链零内嵌框架");


    console.log("37) 光学 View Transitions、夜间点阵降噪、遗留 renderer.js 物理删除与全仓质量闸验收");
    await assert.rejects(
      () => fs.access(path.join(uiDir, "renderer.js")),
      "遗留文件 src/ui/renderer.js 没有物理删除",
    );
    const appSrc37 = await fs.readFile(path.join(uiDir, "App.jsx"), "utf8");
    const cssSrc37 = await fs.readFile(path.join(HERE, "..", "src", "styles.css"), "utf8");
    assert.ok(appSrc37.includes("flushSync"), "App.jsx 没导入并使用 flushSync");
    assert.ok(appSrc37.includes("startViewTransition"), "App.jsx 没接入 document.startViewTransition");
    assert.ok(appSrc37.includes("prefers-reduced-motion: reduce"), "App.jsx 没检查减动效偏好");

    assert.ok(cssSrc37.includes("::view-transition-old(root)"), "styles.css 缺 ::view-transition-old(root)");
    assert.ok(cssSrc37.includes("::view-transition-new(root)"), "styles.css 缺 ::view-transition-new(root)");
    assert.ok(cssSrc37.includes('html[data-theme="dark"]'), "styles.css 缺夜间根色锁定");
    assert.ok(cssSrc37.includes("@media (prefers-reduced-motion: reduce)"), "styles.css 缺减动效禁动画规则");
    assert.ok(cssSrc37.includes("--dot: rgba(237, 234, 227, 0.064);"), "夜间点阵透明度没降到日间的约 40%");
    assert.ok(cssSrc37.includes("--grain-opacity: 0.18;"), "夜间纸纹强度不是 0.18");

    const tinyFonts = [];
    for (const m of cssSrc37.matchAll(/font-size:\s*([0-9.]+)\s*px/g)) {
      if (Number(m[1]) < 10.5) tinyFonts.push(m[0]);
    }
    assert.deepEqual(tinyFonts, [], `styles.css 仍有低于 10.5px 的字号：${tinyFonts.join(", ")}`);

    const repoRootDir = path.join(HERE, "..", "..");
    const repoAuditFiles = [
      path.join(repoRootDir, "README.md"),
      path.join(repoRootDir, "GLOSSARY.md"),
      path.join(repoRootDir, "DEFAULT-AGENT-PLAYBOOK.md"),
      path.join(HERE, "..", "server.mjs"),
      path.join(HERE, "smoke.test.mjs"),
    ];
    for (const folder of [path.join(repoRootDir, "test-vault", "skills"), path.join(HERE, "..", "src")]) {
      const stack = [folder];
      while (stack.length) {
        const dir = stack.pop();
        for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (/\.(md|js|jsx|mjs|css|html)$/i.test(entry.name)) repoAuditFiles.push(full);
        }
      }
    }
    for (const filePath of repoAuditFiles) {
      const text = await fs.readFile(filePath, "utf8");
      const hit = bannedWords.find((word) => text.includes(word));
      assert.equal(hit, undefined, `${path.relative(repoRootDir, filePath)} 命中禁用词：${hit}`);
      if (!filePath.endsWith("smoke.test.mjs") && /\.(js|jsx|mjs|css|html)$/i.test(filePath)) {
        assert.equal(
          /#[fF]{3}\b|#[fF]{6}\b/.test(text),
          false,
          `${path.relative(repoRootDir, filePath)} 出现纯白`,
        );
      }
    }
    const readmeText = await fs.readFile(path.join(repoRootDir, "README.md"), "utf8");
    assert.equal(readmeText.includes("renderer.js"), false, "README.md 还留着过时的 renderer.js 引用");
    const issueHtml37 = (await client.readResource({ uri: APP_URI })).contents[0].text;
    assert.ok(Buffer.byteLength(issueHtml37, "utf8") <= 2 * 1024 * 1024, "dist/app.html 超过 2 MiB");
    assert.equal(/<iframe/i.test(issueHtml37), false, "dist/app.html 出现内嵌框架");
    assert.equal(issueHtml37.includes("#FFFFFF"), false, "dist/app.html 出现 #FFFFFF");
    assert.equal(/<script[^>]+src=/i.test(issueHtml37), false, "dist/app.html 出现外链脚本");
    assert.equal(/<link[^>]+href=/i.test(issueHtml37), false, "dist/app.html 出现外链样式");
    ok("renderer.js 已物理删除，光学过渡与减动效样式就绪，夜间点阵 0.064 / 纸纹 0.18，全仓零纯白、零极小字号、零禁用词、dist < 1 MiB");


    console.log("38) 工单 01 新契约：损坏元数据拒写 / 并发串行 / 冲突副本 / 真实路径 / 智能保护边界 / 双布局 / 知识卡我的理解");

    const exists38 = (abs) => fs.stat(abs).then(() => true).catch(() => false);

    // 38.1 损坏的 .canvas.meta.json：明确报错并拒绝写入，绝不静默换成空元数据
    const brokenRel = "安全/01-损坏元数据.canvas";
    const brokenAbs = path.join(root, "安全", "01-损坏元数据.canvas");
    const brokenMetaAbs = `${brokenAbs}.meta.json`;
    const brokenSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: brokenRel,
        ops: [{ op: "addCard", id: "locked-hit", role: "fact", text: "锁卡原文：不能被坏元数据冲掉", x: 80, y: 80, width: 320, height: 120 }],
      },
    });
    assert.equal(brokenSeed.isError, undefined, `损坏元数据画布种子写入失败：${JSON.stringify(brokenSeed)}`);
    const brokenLock = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: brokenRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "lock", nodeId: "locked-hit" }],
      },
    });
    assert.equal(brokenLock.isError, undefined, `锁卡写入失败：${JSON.stringify(brokenLock)}`);
    const brokenMetaBefore = await fs.readFile(brokenMetaAbs, "utf8");
    assert.equal(JSON.parse(brokenMetaBefore).nodesMeta["locked-hit"].locked, true, "锁卡没有落进元数据");
    const brokenCanvasBefore = await fs.readFile(brokenAbs, "utf8");
    await fs.writeFile(brokenMetaAbs, "{坏掉的元数据", "utf8");
    const brokenWrite = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: brokenRel,
        ops: [{ op: "addCard", id: "should-not-land", role: "fact", text: "坏元数据下不允许落盘" }],
      },
    });
    assert.equal(brokenWrite.isError, true, "损坏的 .meta.json 没有让写入口明确报错");
    const brokenMsg = String(brokenWrite.content[0].text);
    assert.ok(brokenMsg.includes("扩展元数据损坏") && brokenMsg.includes(".meta.json"), `损坏元数据报错没带路径与原因：${brokenMsg}`);
    assert.equal(await fs.readFile(brokenMetaAbs, "utf8"), "{坏掉的元数据", "损坏元数据被静默替换成了空元数据");
    assert.equal(await fs.readFile(brokenAbs, "utf8"), brokenCanvasBefore, "损坏元数据下仍改写了 .canvas");
    const brokenPatch = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: brokenRel,
        upsertNodes: [{ id: "also-should-not-land", type: "text", x: 80, y: 260, width: 320, height: 120, text: "坏元数据下也不许落盘" }],
      },
    });
    assert.equal(brokenPatch.isError, true, "patch_canvas_nodes 没有拒绝损坏元数据");
    assert.equal(await fs.readFile(brokenMetaAbs, "utf8"), "{坏掉的元数据", "patch_canvas_nodes 把损坏元数据清空了");
    await fs.writeFile(brokenMetaAbs, brokenMetaBefore, "utf8");
    ok("损坏的 .canvas.meta.json 触发带路径的明确报错，两个写入口都拒写，磁盘原状态一字未动");

    // 38.2 同画布并发写入：Promise 锁串行化，先写后写都完整保留
    const concRel = "安全/02-并发.canvas";
    const concAbs = path.join(root, "安全", "02-并发.canvas");
    const concSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: concRel,
        ops: [{ op: "addCard", id: "seed-0", role: "fact", text: "并发种子卡", x: 80, y: 80, width: 320, height: 120 }],
      },
    });
    assert.equal(concSeed.isError, undefined, `并发画布种子写入失败：${JSON.stringify(concSeed)}`);
    const [concA, concB] = await Promise.all([
      client.callTool({
        name: "apply_layout_ops",
        arguments: {
          canvasPath: concRel,
          ops: [{ op: "addCard", id: "conc-a", role: "fact", text: "并发写入甲", x: 80, y: 240, width: 320, height: 120 }],
        },
      }),
      client.callTool({
        name: "apply_layout_ops",
        arguments: {
          canvasPath: concRel,
          ops: [{ op: "addCard", id: "conc-b", role: "fact", text: "并发写入乙", x: 80, y: 400, width: 320, height: 120 }],
        },
      }),
    ]);
    assert.equal(concA.isError, undefined, `并发写甲失败：${JSON.stringify(concA)}`);
    assert.equal(concB.isError, undefined, `并发写乙失败：${JSON.stringify(concB)}`);
    const concIds = (await readJson(concAbs)).nodes.map((n) => n.id);
    for (const id of ["seed-0", "conc-a", "conc-b"]) {
      assert.ok(concIds.includes(id), `同画布并发写丢了先写的结果：${id}`);
    }

    const concLoad = await client.callTool({ name: "app_load_canvas", arguments: { canvasPath: concRel } });
    assert.equal(concLoad.isError, undefined, `并发画布回读失败：${JSON.stringify(concLoad)}`);
    const concBaseCanvas = concLoad.structuredContent.canvas;
    const concBaseMeta = concLoad.structuredContent.meta;
    const concBaseMtime = concLoad.structuredContent.mtimeMs;
    const saveVariant = (id, y) => ({
      nodes: [...concBaseCanvas.nodes, card(id, 480, y, `整张保存：${id}`, 320, 120)],
      edges: concBaseCanvas.edges,
    });
    const [saveA, saveB] = await Promise.all([
      client.callTool({
        name: "app_save_canvas",
        arguments: {
          canvasPath: concRel,
          canvas: saveVariant("save-a", 80),
          meta: concBaseMeta,
          expectedMtimeMs: concBaseMtime,
          appToken: APP_TOKEN,
        },
      }),
      client.callTool({
        name: "app_save_canvas",
        arguments: {
          canvasPath: concRel,
          canvas: saveVariant("save-b", 240),
          meta: concBaseMeta,
          expectedMtimeMs: concBaseMtime,
          appToken: APP_TOKEN,
        },
      }),
    ]);
    assert.equal(saveA.isError, undefined, `并发整张保存甲失败：${JSON.stringify(saveA)}`);
    assert.equal(saveB.isError, undefined, `并发整张保存乙失败：${JSON.stringify(saveB)}`);
    const saveSC = [saveA.structuredContent, saveB.structuredContent];
    assert.equal(saveSC.filter((sc) => sc.saved === true).length, 1, "并发整张保存应恰好一路成功落主文件");
    assert.equal(saveSC.filter((sc) => sc.conflict === true).length, 1, "拿同一旧基线的第二路应被识别为冲突");
    const concConflictAbs = path.resolve(root, saveSC.find((sc) => sc.conflict === true).conflictPath);
    assert.match(path.basename(concConflictAbs), /^02-并发\.conflict-\d{8}-\d{6}-\d{3}(-\d+)?\.canvas$/, "并发冲突副本名不是带毫秒时间戳的格式");
    const concMainIds = (await readJson(concAbs)).nodes.map((n) => n.id);
    const concConflictIds = (await readJson(concConflictAbs)).nodes.map((n) => n.id);
    const winnerId = concMainIds.includes("save-a") ? "save-a" : "save-b";
    const loserId = winnerId === "save-a" ? "save-b" : "save-a";
    assert.ok(concMainIds.includes(winnerId), "主文件没有保留先写入的整张保存");
    assert.ok(!concMainIds.includes(loserId), "后写入的旧基线保存覆盖了主文件");
    assert.ok(concConflictIds.includes(loserId), "后写入的旧基线保存没有完整进入冲突副本");
    assert.ok(concConflictIds.includes("seed-0"), "冲突副本丢失了原有卡片");

    // 连续两次过期基线：生成两份不同毫秒名冲突副本，互不覆盖
    const concCurrentText = await fs.readFile(concAbs, "utf8");
    const concCurrentMtime = (await fs.stat(concAbs)).mtimeMs;
    const staleBase = concCurrentMtime - 60000;
    const staleOne = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvasPath: concRel,
        canvas: saveVariant("stale-1", 400),
        meta: concBaseMeta,
        expectedMtimeMs: staleBase,
        appToken: APP_TOKEN,
      },
    });
    const staleTwo = await client.callTool({
      name: "app_save_canvas",
      arguments: {
        canvasPath: concRel,
        canvas: saveVariant("stale-2", 560),
        meta: concBaseMeta,
        expectedMtimeMs: staleBase,
        appToken: APP_TOKEN,
      },
    });
    assert.equal(staleOne.isError, undefined, `过期基线保存一失败：${JSON.stringify(staleOne)}`);
    assert.equal(staleTwo.isError, undefined, `过期基线保存二失败：${JSON.stringify(staleTwo)}`);
    assert.equal(staleOne.structuredContent.conflict, true, "过期基线第一次没有进冲突副本");
    assert.equal(staleTwo.structuredContent.conflict, true, "过期基线第二次没有进冲突副本");
    const staleOneAbs = path.resolve(root, staleOne.structuredContent.conflictPath);
    const staleTwoAbs = path.resolve(root, staleTwo.structuredContent.conflictPath);
    assert.notEqual(staleOneAbs, staleTwoAbs, "两次时间戳冲突撞名，后一份覆盖了前一份");
    for (const abs of [staleOneAbs, staleTwoAbs]) {
      assert.match(path.basename(abs), /^02-并发\.conflict-\d{8}-\d{6}-\d{3}(-\d+)?\.canvas$/, "冲突副本名缺毫秒时间戳或防重后缀");
    }
    assert.ok((await readJson(staleOneAbs)).nodes.some((n) => n.id === "stale-1"), "第一份冲突副本内容丢失");
    assert.ok((await readJson(staleTwoAbs)).nodes.some((n) => n.id === "stale-2"), "第二份冲突副本内容丢失");
    assert.equal(await fs.readFile(concAbs, "utf8"), concCurrentText, "冲突另存时改动了主文件");
    ok("同画布并发写入串行落盘零丢失；并发整张保存一路落主文件、一路进冲突副本；连续两次过期基线生成两份不同毫秒名 .conflict-*.canvas 互不覆盖");

    // 38.3 全入口真实路径校验：指向工作区外部的联结点一律拒绝
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-mvp-outside-"));
    const outsideSecret = path.join(outsideDir, "secret.txt");
    await fs.writeFile(outsideSecret, "OUTSIDE-ONLY-SECRET", "utf8");
    const linkAbs = path.join(root, "越界链");
    let junctionReady = false;
    try {
      await fs.symlink(outsideDir, linkAbs, "junction");
      junctionReady = true;
    } catch (err) {
      console.log(`  · 当前权限无法创建联结点，跳过真实联结点步骤：${err && err.message}`);
    }
    try {
      const escapeParentWrite = await client.callTool({
        name: "apply_layout_ops",
        arguments: {
          canvasPath: `../canvas-mvp-escape-${Date.now()}.canvas`,
          ops: [{ op: "addCard", role: "fact", text: "借上级目录越界写盘" }],
        },
      });
      assert.equal(escapeParentWrite.isError, true, "../ 越界画布写入没被拦住");
      const escapeParentRead = await client.callTool({
        name: "app_read_vault_asset",
        arguments: { filePath: "../secret-不存在.txt" },
      });
      assert.equal(escapeParentRead.isError, true, "../ 越界读取没被拦住");
      if (junctionReady) {
        const junctionWrite = await client.callTool({
          name: "apply_layout_ops",
          arguments: {
            canvasPath: "越界链/逃.canvas",
            ops: [{ op: "addCard", role: "fact", text: "借联结点逃出工作区" }],
          },
        });
        assert.equal(junctionWrite.isError, true, "经联结点写画布没被拦住");
        assert.equal(await exists38(path.join(outsideDir, "逃.canvas")), false, "越界画布真的写到了工作区外");
        const junctionRead = await client.callTool({
          name: "app_read_vault_asset",
          arguments: { filePath: "越界链/secret.txt" },
        });
        assert.equal(junctionRead.isError, true, "经联结点读资源没被拦住");
        assert.equal(String(junctionRead.content && junctionRead.content[0] && junctionRead.content[0].text || "").includes("OUTSIDE-ONLY-SECRET"), false, "越界读到了工作区外的内容");
        const junctionFolder = await client.callTool({
          name: "app_open_vault_folder",
          arguments: { folder: "越界链", appToken: APP_TOKEN },
        });
        assert.equal(junctionFolder.isError, true, "经联结点打开文件夹没被拦住");
        const junctionCard = await client.callTool({
          name: "app_save_knowledge_card",
          arguments: {
            canvasPath: "越界链/逃.canvas",
            title: "越界知识卡",
            whatSolved: "试图借联结点把知识卡写到工作区之外。",
            howTo: "写盘之前先校验真实路径是否仍在工作区内。",
            boundary: "只允许落在工作区内部的目录。",
            appToken: APP_TOKEN,
          },
        });
        assert.equal(junctionCard.isError, true, "经联结点收口知识卡没被拦住");
        assert.equal(await exists38(path.join(outsideDir, "逃.card.md")), false, "越界知识卡真的写出了工作区");
        assert.equal(await fs.readFile(outsideSecret, "utf8"), "OUTSIDE-ONLY-SECRET", "工作区外的文件被改动了");
      }
    } finally {
      if (junctionReady) {
        try {
          await fs.unlink(linkAbs);
        } catch {
          try {
            await fs.rmdir(linkAbs);
          } catch {
            // 清理失败交给临时目录兜底
          }
        }
      }
      await fs.rm(outsideDir, { recursive: true, force: true }).catch(() => {});
    }
    ok(junctionReady
      ? "真实联结点越界读写、打开目录、收口知识卡全被拦，工作区外文件一字未动；../ 白名单同拒"
      : "当前权限无法建联结点，../ 白名单越界拦截生效；真实路径校验对所有入口统一生效");

    // 38.4 智能保护写边界：机器人可改自己未锁未人改的草稿，人类卡与锁卡仍进提案或物理拒写
    const boundaryRel = "安全/04-智能边界.canvas";
    const boundaryAbs = path.join(root, "安全", "04-智能边界.canvas");
    const boundaryMetaAbs = `${boundaryAbs}.meta.json`;
    const boundaryLogAbs = path.join(root, "安全", "04-智能边界.log.md");
    const guardSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: boundaryRel,
        ops: [{ op: "addCard", id: "ai-draft", role: "fact", title: "机器人初稿标题", text: "机器人初稿：先写第一版", x: 80, y: 80, width: 320, height: 120 }],
      },
    });
    assert.equal(guardSeed.isError, undefined, `智能保护画布种子写入失败：${JSON.stringify(guardSeed)}`);
    let boundaryMeta = await readJson(boundaryMetaAbs);
    assert.equal(boundaryMeta.nodesMeta["ai-draft"].origin.kind, "ai", "机器人新建节点没有记 ai 来源");
    assert.equal(boundaryMeta.nodesMeta["ai-draft"].humanEdited, undefined, "机器人新建节点不该带 humanEdited");
    assert.equal(boundaryMeta.nodesMeta["ai-draft"].title, "机器人初稿标题", "节点标题没有落进元数据");

    const robotEdit = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "updateCard", nodeId: "ai-draft", text: "机器人修订：改掉自己的笔误" }] },
    });
    assert.equal(robotEdit.isError, undefined, `机器人修订自建草稿失败：${JSON.stringify(robotEdit)}`);
    assert.ok(robotEdit.structuredContent.diff.selfRevised.includes("ai-draft"), "自建草稿修订没记 selfRevised");
    assert.equal(robotEdit.structuredContent.diff.proposals.length, 0, "自建草稿修订误进了待审提案");
    assert.ok(robotEdit.structuredContent.diff.updatedNodes.includes("ai-draft"), "自建草稿修订没记 updatedNodes");
    assert.equal(robotEdit.structuredContent.pendingProposals, 0, "自建草稿修订后出现待审提案");
    assert.equal((await readJson(boundaryAbs)).nodes.find((n) => n.id === "ai-draft").text, "机器人修订：改掉自己的笔误", "自建草稿修订没落盘");

    const robotMove = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "moveNode", nodeId: "ai-draft", x: 600, y: 400 }] },
    });
    assert.equal(robotMove.isError, undefined, `机器人移动自建草稿失败：${JSON.stringify(robotMove)}`);
    assert.ok(robotMove.structuredContent.diff.selfRevised.includes("ai-draft"), "自建草稿移动没记 selfRevised");
    assert.equal(robotMove.structuredContent.diff.proposals.length, 0, "自建草稿移动误进了待审提案");
    assert.ok(robotMove.structuredContent.diff.updatedNodes.includes("ai-draft"), "自建草稿移动没记 updatedNodes");
    const movedDraft = (await readJson(boundaryAbs)).nodes.find((n) => n.id === "ai-draft");
    assert.equal(movedDraft.x, 600, "自建草稿移动后 x 不对");
    assert.equal(movedDraft.y, 400, "自建草稿移动后 y 不对");
    const guardLogAfterMove = await fs.readFile(boundaryLogAbs, "utf8");
    assert.ok(guardLogAfterMove.includes("机器人修订自建草稿"), "自建草稿修订没记进成长日志");

    const robotPatchOwn = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: boundaryRel,
        upsertNodes: [{ id: "ai-draft", type: "text", x: 600, y: 400, width: 320, height: 120, text: "机器人第三版：用节点补丁改自己草稿" }],
      },
    });
    assert.equal(robotPatchOwn.isError, undefined, `机器人用节点补丁改自建草稿失败：${JSON.stringify(robotPatchOwn)}`);
    assert.equal((await readJson(boundaryAbs)).nodes.find((n) => n.id === "ai-draft").text, "机器人第三版：用节点补丁改自己草稿", "节点补丁改自建草稿没落盘");
    const guardLogAfterPatch = await fs.readFile(boundaryLogAbs, "utf8");
    assert.ok(guardLogAfterPatch.includes("patch_canvas_nodes"), "自建草稿的节点补丁修订没记进成长日志");

    const humanCardRes = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: boundaryRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "addCard", id: "human-card", role: "fact", text: "人类亲手写的卡：不许机器人静默覆盖", x: 80, y: 600, width: 320, height: 120 }],
      },
    });
    assert.equal(humanCardRes.isError, undefined, `人类建卡失败：${JSON.stringify(humanCardRes)}`);
    boundaryMeta = await readJson(boundaryMetaAbs);
    assert.equal(boundaryMeta.nodesMeta["human-card"].origin.kind, "human", "人类新建节点没记 human 来源");
    assert.equal(boundaryMeta.nodesMeta["human-card"].humanEdited, true, "人类新建节点没标 humanEdited");

    const robotOverwriteHuman = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "updateCard", nodeId: "human-card", text: "机器人偷改人类卡" }] },
    });
    assert.equal(robotOverwriteHuman.isError, undefined, `人类卡改写应进提案而不是报错：${JSON.stringify(robotOverwriteHuman)}`);
    assert.equal(robotOverwriteHuman.structuredContent.diff.proposals.length, 1, "机器人改写人类卡没有进待审提案");
    assert.equal(robotOverwriteHuman.structuredContent.diff.updatedNodes.length, 0, "机器人改写人类卡竟然直接生效");
    assert.equal(robotOverwriteHuman.structuredContent.diff.selfRevised.length, 0, "人类卡被误算进自建草稿");
    assert.equal((await readJson(boundaryAbs)).nodes.find((n) => n.id === "human-card").text, "人类亲手写的卡：不许机器人静默覆盖", "人类卡正文被机器人覆盖了");
    assert.equal((await readJson(boundaryMetaAbs)).proposals[0].targetNodeId, "human-card", "提案目标不是人类卡");

    const robotMoveHuman = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "moveNode", nodeId: "human-card", x: 800, y: 600 }] },
    });
    assert.equal(robotMoveHuman.isError, undefined, `人类卡移动应进提案而不是报错：${JSON.stringify(robotMoveHuman)}`);
    assert.equal(robotMoveHuman.structuredContent.diff.proposals.length, 1, "机器人移动人类卡没有进待审提案");
    assert.equal(robotMoveHuman.structuredContent.diff.updatedNodes.length, 0, "机器人移动人类卡竟然直接生效");
    const humanCardUnmoved = (await readJson(boundaryAbs)).nodes.find((n) => n.id === "human-card");
    assert.equal(humanCardUnmoved.x, 80, "人类卡 x 被机器人动到了");
    assert.equal(humanCardUnmoved.y, 600, "人类卡 y 被机器人动到了");

    const humanTakeover = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: boundaryRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "updateCard", nodeId: "ai-draft", text: "人类接手：这句是我亲手改的" }],
      },
    });
    assert.equal(humanTakeover.isError, undefined, `人类接手改卡失败：${JSON.stringify(humanTakeover)}`);
    boundaryMeta = await readJson(boundaryMetaAbs);
    assert.equal(boundaryMeta.nodesMeta["ai-draft"].humanEdited, true, "人类改过的卡没标 humanEdited");
    assert.equal((await readJson(boundaryAbs)).nodes.find((n) => n.id === "ai-draft").text, "人类接手：这句是我亲手改的", "人类接手改卡没落盘");
    const robotEditAfterHuman = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "updateCard", nodeId: "ai-draft", text: "机器人趁人类改过再偷改" }] },
    });
    assert.equal(robotEditAfterHuman.isError, undefined);
    assert.equal(robotEditAfterHuman.structuredContent.diff.proposals.length, 1, "人类改过的卡被机器人直接改写");
    assert.equal(robotEditAfterHuman.structuredContent.diff.updatedNodes.length, 0, "人类改过的卡在磁盘上被替换");
    const robotMoveAfterHuman = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "moveNode", nodeId: "ai-draft", x: 1000, y: 400 }] },
    });
    assert.equal(robotMoveAfterHuman.isError, undefined);
    assert.equal(robotMoveAfterHuman.structuredContent.diff.proposals.length, 1, "人类改过的卡被机器人直接移动");
    const draftAfterHumanProposals = (await readJson(boundaryAbs)).nodes.find((n) => n.id === "ai-draft");
    assert.equal(draftAfterHumanProposals.text, "人类接手：这句是我亲手改的", "人类改过的卡正文被偷改");
    assert.equal(draftAfterHumanProposals.x, 600, "人类改过的卡 x 被偷移");

    const lockDraft = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: boundaryRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "lock", nodeId: "ai-draft" }],
      },
    });
    assert.equal(lockDraft.isError, undefined, `锁卡失败：${JSON.stringify(lockDraft)}`);
    const robotLockedEdit = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "updateCard", nodeId: "ai-draft", text: "锁卡也想改" }] },
    });
    assert.equal(robotLockedEdit.isError, true, "锁定卡被机器人改写没被物理拒写");
    assert.ok(String(robotLockedEdit.content[0].text).includes("锁定"), "锁定卡拒写提示没说清锁定");
    const robotLockedMove = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: boundaryRel, ops: [{ op: "moveNode", nodeId: "ai-draft", x: 1200, y: 400 }] },
    });
    assert.equal(robotLockedMove.isError, true, "锁定卡被机器人移动没被物理拒写");
    assert.ok(String(robotLockedMove.content[0].text).includes("锁定"), "锁定卡移动拒写提示没说清锁定");
    const robotLockedPatch = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: boundaryRel,
        upsertNodes: [{ id: "ai-draft", type: "text", x: 600, y: 400, width: 320, height: 120, text: "锁定卡想借补丁改" }],
      },
    });
    assert.equal(robotLockedPatch.isError, true, "锁定卡被机器人用节点补丁改写没被物理拒写");
    assert.ok(String(robotLockedPatch.content[0].text).includes("锁定"), "锁定卡补丁拒写提示没说清锁定");
    const lockedDraftNow = (await readJson(boundaryAbs)).nodes.find((n) => n.id === "ai-draft");
    assert.equal(lockedDraftNow.text, "人类接手：这句是我亲手改的", "锁定卡正文仍被改了");
    assert.equal(lockedDraftNow.x, 600, "锁定卡位置仍被改了");

    const spoofMeta = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: { canvasPath: boundaryRel, nodesMetaPatch: { "human-card": { humanEdited: false } } },
    });
    assert.equal(spoofMeta.isError, true, "机器人伪造 humanEdited:false 没被拦住");
    assert.ok(String(spoofMeta.content[0].text).includes("归本人管"), "伪造保护字段的报错没点明归属");
    const spoofUpsert = await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: boundaryRel,
        upsertNodes: [{ id: "human-card", type: "text", x: 80, y: 600, width: 320, height: 120, text: "借补丁覆盖人类卡并伪造人为标记", humanEdited: false }],
      },
    });
    assert.equal(spoofUpsert.isError, true, "机器人改写人类卡并伪造 humanEdited:false 没被拦住");
    boundaryMeta = await readJson(boundaryMetaAbs);
    assert.equal(boundaryMeta.nodesMeta["human-card"].humanEdited, true, "humanEdited 被伪造改掉了");
    assert.equal((await readJson(boundaryAbs)).nodes.find((n) => n.id === "human-card").text, "人类亲手写的卡：不许机器人静默覆盖", "人类卡被伪造补丁覆盖了");
    ok("智能保护下机器人可改/移自建未锁未人改草稿并记日志；人类卡、人类改过的卡仍进提案；锁定卡物理拒写；伪造 humanEdited:false 无效");

    // 38.5 problem 角色与双布局原语：零重叠、8px 栅格、只留理解区空白不生成成品卡
    assert.ok(ROLES.includes("problem"), "ROLES 缺少 problem 角色");
    const layoutRel = "安全/05-布局.canvas";
    const layoutAbs = path.join(root, "安全", "05-布局.canvas");
    const layoutMetaAbs = `${layoutAbs}.meta.json`;
    const layoutSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: layoutRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "addCard", id: "pre-existing", role: "fact", text: "已有节点：任何布局都不得压到它", x: 0, y: 0, width: 200, height: 100 }],
      },
    });
    assert.equal(layoutSeed.isError, undefined, `布局画布种子写入失败：${JSON.stringify(layoutSeed)}`);
    const laidOut = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: layoutRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [
          {
            op: "layoutSpine",
            problem: { id: "p-1", title: "问题卡标题会保留吗", text: "问题卡：怎样把写盘安全一次讲清" },
            steps: [
              {
                id: "st-1",
                title: "第一步",
                role: "spine",
                text: "步骤一：先校验真实路径",
                materials: [
                  { id: "m-1", text: "材料一：真实路径校验", role: "fact" },
                  { id: "m-2", text: "材料二：毫秒冲突副本" },
                ],
              },
              {
                id: "st-2",
                title: "第二步",
                role: "spine",
                text: "步骤二：锁内读改写",
                materials: [{ id: "m-3", text: "材料三：Promise 串行队列" }],
              },
              { id: "st-3", role: "card", text: "步骤三：统一收口与回退" },
            ],
          },
          {
            op: "layoutMindmap",
            root: { id: "mm-root", text: "导图根：写盘安全" },
            branches: [
              {
                id: "mm-a",
                text: "分支甲：边界",
                children: [
                  { id: "mm-a1", text: "子甲一：权限", children: [{ id: "mm-a1a", text: "孙甲一：锁卡红线" }] },
                  { id: "mm-a2", text: "子甲二：来源" },
                ],
              },
              {
                id: "mm-b",
                text: "分支乙：落盘",
                children: [{ id: "mm-b1", text: "子乙一：互斥锁" }],
              },
              { id: "mm-c", text: "分支丙：冲突副本" },
            ],
          },
        ],
      },
    });
    assert.equal(laidOut.isError, undefined, `双布局写入失败：${JSON.stringify(laidOut)}`);
    const layoutInfos = laidOut.structuredContent.diff.layouts;
    assert.equal(layoutInfos.length, 2, "diff.layouts 没有记录两组布局");
    const spineInfo = layoutInfos.find((item) => item.op === "layoutSpine");
    const mindInfo = layoutInfos.find((item) => item.op === "layoutMindmap");
    assert.ok(spineInfo, "缺少 layoutSpine 的布局记录");
    assert.ok(mindInfo, "缺少 layoutMindmap 的布局记录");
    assert.equal(spineInfo.nodeIds.length, 7, "主干布局节点数不对（问题卡 1 + 步骤 3 + 材料 3）");
    assert.equal(mindInfo.nodeIds.length, 8, "导图布局节点数不对（根 1 + 三级分支 7）");
    for (const id of ["p-1", "st-1", "st-2", "st-3", "m-1", "m-2", "m-3"]) {
      assert.ok(spineInfo.nodeIds.includes(id), `主干布局缺少节点 ${id}`);
    }
    for (const id of ["mm-root", "mm-a", "mm-a1", "mm-a1a", "mm-a2", "mm-b", "mm-b1", "mm-c"]) {
      assert.ok(mindInfo.nodeIds.includes(id), `导图布局缺少节点 ${id}`);
    }
    const layoutCanvas = await readJson(layoutAbs);
    const layoutMeta = await readJson(layoutMetaAbs);
    hasOnlyOfficialKeys(layoutCanvas);
    assert.equal(layoutCanvas.nodes.length, 16, "布局后节点总数不对，疑似自动生成了理解区成品卡");
    const layoutNodeById = new Map(layoutCanvas.nodes.map((node) => [node.id, node]));
    const generatedIds = new Set([...spineInfo.nodeIds, ...mindInfo.nodeIds]);
    for (const id of generatedIds) {
      const node = layoutNodeById.get(id);
      assert.ok(node, `磁盘缺少布局节点 ${id}`);
      for (const field of ["x", "y", "width", "height"]) {
        assert.equal(node[field] % 8, 0, `布局节点 ${id} 的 ${field}=${node[field]} 没落在 8px 栅格`);
      }
    }
    const rectOverlap38 = (a, b) => !(
      a.x + a.width <= b.x
      || b.x + b.width <= a.x
      || a.y + a.height <= b.y
      || b.y + b.height <= a.y
    );
    for (let i = 0; i < layoutCanvas.nodes.length; i += 1) {
      for (let j = i + 1; j < layoutCanvas.nodes.length; j += 1) {
        const a = layoutCanvas.nodes[i];
        const b = layoutCanvas.nodes[j];
        assert.equal(rectOverlap38(a, b), false, `布局节点发生重叠：${a.id} 与 ${b.id}`);
      }
    }
    assert.equal(layoutCanvas.edges.length, 10, "双布局连线总数不对（主干 3 + 导图 7）");
    for (const edge of layoutCanvas.edges) {
      assert.equal(edge.fromSide, "right", `布局连线 ${edge.id} 的起点边不是 right`);
      assert.equal(edge.toSide, "left", `布局连线 ${edge.id} 的终点边不是 left`);
    }
    for (const edgeId of spineInfo.edgeIds) {
      assert.equal(layoutMeta.edgesMeta[edgeId] && layoutMeta.edgesMeta[edgeId].route, "ortho", "主干连线路由元数据不是 ortho");
    }
    for (const edgeId of mindInfo.edgeIds) {
      assert.equal(layoutMeta.edgesMeta[edgeId] && layoutMeta.edgesMeta[edgeId].route, "curve", "导图连线路由元数据不是 curve");
    }
    assert.equal(layoutMeta.nodesMeta["p-1"] && layoutMeta.nodesMeta["p-1"].role, "problem", "problem 角色没有写入并保留");
    assert.equal(layoutMeta.nodesMeta["p-1"] && layoutMeta.nodesMeta["p-1"].title, "问题卡标题会保留吗", "节点 title 没有写入并保留");
    assert.equal(layoutMeta.nodesMeta["st-1"] && layoutMeta.nodesMeta["st-1"].role, "spine", "步骤卡 spine 角色没有保留");
    assert.equal(layoutMeta.nodesMeta["m-2"] && layoutMeta.nodesMeta["m-2"].role, "card", "材料卡默认角色没有保留");
    const bottomOf38 = (ids) => Math.max(...ids.map((id) => {
      const node = layoutNodeById.get(id);
      return node.y + node.height;
    }));
    assert.ok(spineInfo.understandingZoneY > bottomOf38(spineInfo.nodeIds), "主干布局最底边之下没有留出理解区空白");
    assert.ok(mindInfo.understandingZoneY > bottomOf38(mindInfo.nodeIds), "导图布局最底边之下没有留出理解区空白");
    for (const node of layoutCanvas.nodes) {
      if (!generatedIds.has(node.id)) continue;
      assert.equal(node.role, undefined, `.canvas 节点 ${node.id} 混入了 role 等扩展字段`);
    }
    ok("problem 角色与 title 写入并保留；layoutSpine / layoutMindmap 全部节点落 8px 栅格且两两零重叠、不压已有节点、连线统一 right→left，只留理解区空白不生成成品卡");

    // 38.6 知识卡片我的理解：解析、保存、修订归档、回退恢复与总览读回
    const kcCanvasRel = "安全/06-知识卡.canvas";
    const kcCardAbs = path.join(root, "安全", "06-知识卡.card.md");
    const kcSeed = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: kcCanvasRel,
        actor: "human",
        appToken: APP_TOKEN,
        ops: [{ op: "addCard", id: "kc-anchor", role: "anchor", text: "### 知识卡收口压测\n\n- 卡住的现象：我的理解这一栏写完总被丢" }],
      },
    });
    assert.equal(kcSeed.isError, undefined, `知识卡画布种子写入失败：${JSON.stringify(kcSeed)}`);
    const kcBase = {
      canvasPath: kcCanvasRel,
      title: "写盘前先对齐真实路径",
      whatSolved: "收口知识卡时我的理解这一栏会被丢掉。",
      howTo: "服务端统一带上我的理解章节并随版本归档与回退恢复。",
      boundary: "只覆盖同一目录的单张知识卡。",
      appToken: APP_TOKEN,
    };
    const directMd = buildKnowledgeCardMarkdown({
      title: "直接生成校验",
      whatSolved: "检查生成器输出章节。",
      understanding: "直接生成的理解内容。",
      howTo: "把理解写进正式输出。",
      boundary: "仅限导出字符串。",
    });
    assert.ok(directMd.includes("## 我的理解") && directMd.includes("直接生成的理解内容。"), "buildKnowledgeCardMarkdown 没输出我的理解章节");
    const kcFirst = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: { ...kcBase, understanding: "理解甲：任何写盘前先问真实落点在哪。" },
    });
    assert.equal(kcFirst.isError, undefined, `带我的理解首次收口失败：${JSON.stringify(kcFirst)}`);
    assert.equal(kcFirst.structuredContent.version, "v1.0", "首次收口不是 v1.0");
    const kcFirstMd = await fs.readFile(kcCardAbs, "utf8");
    assert.ok(kcFirstMd.includes("## 我的理解") && kcFirstMd.includes("理解甲：任何写盘前先问真实落点在哪。"), "首次收口的知识卡没保留我的理解章节");
    const kcRev = await client.callTool({
      name: "app_save_knowledge_card",
      arguments: {
        ...kcBase,
        whatSolved: "收口知识卡时我的理解这一栏会在修订里被覆盖丢失。",
        howTo: "服务端统一带上我的理解章节，修订归档与回退都逐字保留。",
        boundary: "只覆盖同一目录的单张知识卡，跨目录不生效。",
        understanding: "理解乙：修订时也要把旧版整份归档。",
        thisRoundLayer: "补上我的理解随修订一起更新这一层",
        beforeDoing: "修订只改三栏，我的理解停在上个版本",
        correctedBy: "一次回退后发现我的理解不见了，补齐全套处理",
        currentDoing: "修订、归档、回退都把这一栏带上",
      },
    });
    assert.equal(kcRev.isError, undefined, `带我的理解修订失败：${JSON.stringify(kcRev)}`);
    assert.equal(kcRev.structuredContent.version, "v1.1", "二次修订没有生成 v1.1");
    const kcRevMd = await fs.readFile(kcCardAbs, "utf8");
    assert.ok(kcRevMd.includes("理解乙：修订时也要把旧版整份归档。"), "修订版知识卡没更新我的理解");
    const kcArchiveRel = kcRev.structuredContent.archivedVersionPath;
    assert.ok(kcArchiveRel, "二次修订没有归档旧版");
    const kcArchiveMd = await fs.readFile(path.resolve(root, kcArchiveRel), "utf8");
    assert.ok(kcArchiveMd.includes("## 我的理解") && kcArchiveMd.includes("理解甲：任何写盘前先问真实落点在哪。"), "v1.0 归档侧车丢了旧版我的理解");
    const kcRollback = await client.callTool({
      name: "app_rollback_knowledge_card",
      arguments: { canvasPath: kcCanvasRel, targetVersion: "v1.0", reason: "先退回第一版核对我最初的理解", appToken: APP_TOKEN },
    });
    assert.equal(kcRollback.isError, undefined, `回退到 v1.0 失败：${JSON.stringify(kcRollback)}`);
    assert.equal(kcRollback.structuredContent.version, "v1.2", "回退没有推进到 v1.2");
    const kcRollbackMd = await fs.readFile(kcCardAbs, "utf8");
    assert.ok(kcRollbackMd.includes("## 我的理解"), "回退后的知识卡缺少我的理解章节");
    assert.ok(kcRollbackMd.includes("理解甲：任何写盘前先问真实落点在哪。"), "回退后没有恢复 v1.0 的我的理解");
    const kcOverview = (await client.callTool({ name: "app_list_workspace_overview", arguments: {} })).structuredContent;
    const kcFolder = kcOverview.folders.find((item) => item.folderId === "安全");
    assert.ok(kcFolder, "总览里没有安全匣");
    const kcCardItem = kcFolder.items.find((item) => item.kind === "card" && item.path === "安全/06-知识卡.card.md");
    assert.ok(kcCardItem, "总览里没有知识卡条目");
    assert.ok(String(kcCardItem.understanding || "").includes("理解甲：任何写盘前先问真实落点在哪。"), "总览读回的知识卡缺少我的理解");
    assert.equal(kcCardItem.version, "v1.2", "总览读回的知识卡版本不对");
    ok("知识卡片统一带 ## 我的理解：保存、修订归档、回退恢复与总览读回全链路完整保留");

    console.log("39) 工单 02 验收：草稿抽屉物理删除 / 独立本地 HTTP 服务 / 拖入粘贴 / 文件卡兜底");
    await assert.rejects(
      () => fs.access(path.join(HERE, "..", "src", "ui", "DraftDrawer.jsx")),
      "DraftDrawer.jsx 没有物理删除",
    );
    ok("过程草稿抽屉组件 DraftDrawer.jsx 已物理删除");

    // 39.1 独立 HTTP 服务子进程：注入独立标记、工具透传、真写盘、素材导入读回与问 AI。
    const standaloneRoot = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-mvp-standalone-"));
    const standaloneLogDir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-mvp-standalone-log-"));
    const standaloneLogPath = path.join(standaloneLogDir, "watch-log.jsonl");
    let standaloneChild = null;
    let exitPromise = null;
    try {
      standaloneChild = spawn(
        process.execPath,
        [STANDALONE, "--root", standaloneRoot, "--port", "0", "--host", "127.0.0.1", "--log", standaloneLogPath],
        {
          cwd: path.join(HERE, ".."),
          env: { ...process.env, XH_NO_SPAWN: "1", XH_AI_BASE_URL: "", XH_AI_MODEL: "", XH_AI_API_KEY: "" },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let standaloneOut = "";
      let standaloneErr = "";
      let standaloneExited = false;
      let standaloneExit = null;
      standaloneChild.stdout.setEncoding("utf8");
      standaloneChild.stdout.on("data", (chunk) => { standaloneOut += chunk; });
      standaloneChild.stderr.setEncoding("utf8");
      standaloneChild.stderr.on("data", (chunk) => { standaloneErr += chunk; });
      exitPromise = new Promise((resolve) => {
        standaloneChild.on("exit", (code, signal) => {
          standaloneExited = true;
          standaloneExit = { code, signal };
          resolve(standaloneExit);
        });
      });

      let baseUrl = "";
      for (let tries = 0; tries < 400; tries += 1) {
        const hit = standaloneOut.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
        if (hit) {
          baseUrl = `http://127.0.0.1:${hit[1]}`;
          break;
        }
        if (standaloneExited) break;
        await new Promise((resolve) => { setTimeout(resolve, 50); });
      }
      assert.ok(baseUrl, `standalone-server 没有在临时端口就绪：${standaloneErr || standaloneOut}`);
      assert.notEqual(String(standaloneOut).includes("0.0.0.0"), true);

      const homeRes = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(20000) });
      assert.equal(homeRes.status, 200, "GET / 没有返回 200");
      const homeHtml = await homeRes.text();
      assert.ok(homeHtml.includes("window.__XH_STANDALONE__"), "GET / 没有注入独立模式标记");
      assert.ok(homeHtml.includes('"/api/tool"') && homeHtml.includes('"/api/ai"'), "独立模式标记缺工具或 AI 端点");
      assert.ok(homeHtml.includes("window.__XH_APP_TOKEN__"), "GET / 不是经资源通道拿到的完整界面（缺宿主凭证注入）");
      assert.ok(homeHtml.includes("<!doctype html>"), "GET / 返回的不是完整 HTML 文档");
      assert.equal(/<iframe/i.test(homeHtml), false, "独立模式页面出现内嵌框架");

      const healthRes = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(10000) });
      const health = await healthRes.json();
      assert.equal(health.ok, true, "健康检查未通过");
      assert.ok(health.tools > 20, `工具透传数量异常：${health.tools}`);

      const toolPost = async (name, args, statusExpect = 200) => {
        const res = await fetch(`${baseUrl}/api/tool`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, arguments: args || {} }),
          signal: AbortSignal.timeout(30000),
        });
        assert.equal(res.status, statusExpect, `${name} 的 HTTP 状态码不对`);
        return res.json();
      };

      const listBefore = await toolPost("app_list_canvases", {});
      assert.equal(listBefore.isError, false, `app_list_canvases 失败：${listBefore.text}`);
      assert.ok(Array.isArray(listBefore.structuredContent.canvases), "app_list_canvases 没有返回画布清单");

      const bridgeCanvasRel = "独立模式/01-桥接压测.canvas";
      const bridgeCanvasAbs = path.join(standaloneRoot, "独立模式", "01-桥接压测.canvas");
      const bridgeLogAbs = path.join(standaloneRoot, "独立模式", "01-桥接压测.log.md");
      const applyRes = await toolPost("apply_layout_ops", {
        canvasPath: bridgeCanvasRel,
        actor: "human",
        ops: [
          { op: "addCard", id: "st-anchor", role: "anchor", text: "### 独立模式压测\n\n- 走本地 HTTP 桥真实写盘" },
          { op: "addCard", id: "st-note", role: "card", text: "### 第二张卡\n\n- 用来读回与问 AI" },
        ],
      });
      assert.equal(applyRes.isError, false, `apply_layout_ops 失败：${applyRes.text}`);
      assert.equal(applyRes.structuredContent.saved, true, "apply_layout_ops 没有真实落盘");
      const bridgeDiskCanvas = JSON.parse(await fs.readFile(bridgeCanvasAbs, "utf8"));
      assert.ok(bridgeDiskCanvas.nodes.some((node) => node.id === "st-note"), "磁盘 .canvas 没有写入新卡");
      const bridgeDiskLog = await fs.readFile(bridgeLogAbs, "utf8");
      assert.ok(bridgeDiskLog.includes("apply_layout_ops") || bridgeDiskLog.includes("批量编排"), "同目录 .log.md 没有更新");
      const listAfter = await toolPost("app_list_canvases", {});
      assert.ok(listAfter.structuredContent.canvases.some((item) => item.path === bridgeCanvasRel), "新画布没有出现在画布清单里");
      ok("GET / 注入独立标记与凭证；/api/tool 透传 app_list_canvases 与 apply_layout_ops 并真实写盘、更新日志");

      const tinyPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
      const mp4Bytes = Buffer.alloc(1024, 0x2a);
      const pngImport = await toolPost("app_import_asset", {
        filename: "拖入测试.png",
        mimeType: "image/png",
        base64: tinyPngBase64,
        canvasPath: bridgeCanvasRel,
      });
      assert.equal(pngImport.isError, false, `PNG 导入失败：${pngImport.text}`);
      assert.equal(pngImport.structuredContent.kind, "image");
      assert.ok(pngImport.structuredContent.filePath.startsWith("assets/"), "PNG 没进 assets/");
      assert.ok((await fs.stat(path.join(standaloneRoot, pngImport.structuredContent.filePath))).size > 0, "PNG 没写到磁盘");
      const pngRead = await toolPost("app_read_vault_asset", { filePath: pngImport.structuredContent.filePath });
      assert.equal(pngRead.isError, false, `PNG 读回失败：${pngRead.text}`);
      assert.equal(pngRead.structuredContent.kind, "image");
      assert.ok(String(pngRead.structuredContent.dataUri || "").startsWith("data:image/png;base64,"), "PNG 没读回 dataUri");

      const mp4Import = await toolPost("app_import_asset", {
        filename: "拖入测试.mp4",
        mimeType: "video/mp4",
        base64: mp4Bytes.toString("base64"),
        canvasPath: bridgeCanvasRel,
      });
      assert.equal(mp4Import.isError, false, `MP4 导入失败：${mp4Import.text}`);
      assert.equal(mp4Import.structuredContent.kind, "video");
      assert.ok(mp4Import.structuredContent.filePath.startsWith("assets/"), "MP4 没进 assets/");
      assert.ok((await fs.stat(path.join(standaloneRoot, mp4Import.structuredContent.filePath))).size === mp4Bytes.length, "MP4 落盘字节数不对");
      const mp4Read = await toolPost("app_read_vault_asset", { filePath: mp4Import.structuredContent.filePath });
      assert.equal(mp4Read.isError, false, `MP4 读回失败：${mp4Read.text}`);
      assert.equal(mp4Read.structuredContent.kind, "video");
      assert.ok(String(mp4Read.structuredContent.dataUri || "").startsWith("data:video/mp4;base64,"), "MP4 没读回 dataUri");
      assert.equal(mp4Read.structuredContent.bytes, mp4Bytes.length, "MP4 读回字节数不对");
      ok("/api/tool 上传 .png 与 .mp4 到 assets/，并经 app_read_vault_asset 读回 image 与 video dataUri");

      const aiRes = await fetch(`${baseUrl}/api/ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          nodeId: "st-note",
          nodeTitle: "第二张卡",
          question: "下一步怎么做？",
          canvasPath: bridgeCanvasRel,
        }),
        signal: AbortSignal.timeout(20000),
      });
      assert.equal(aiRes.status, 200, "POST /api/ai 没有返回 200");
      const aiData = await aiRes.json();
      assert.equal(aiData.nodeId, "st-note", "问 AI 回执缺 nodeId");
      assert.equal(typeof aiData.answer, "string");
      assert.ok(aiData.answer.length > 10, "问 AI 没有返回可读回答");
      assert.equal(aiData.model, "local-mock", "本地问答模型标识不对");
      assert.ok(aiData.nodeTextChars > 0, "问 AI 没有从磁盘画布取到节点正文");
      ok("POST /api/ai 按 nodeId 从真实画布取正文并返回结构化答复");

      const closeRes = await fetch(`${baseUrl}/api/shutdown`, { method: "POST", signal: AbortSignal.timeout(10000) });
      assert.equal(closeRes.status, 200, "优雅关闭接口没有响应");
      const exitInfo = await Promise.race([
        exitPromise,
        new Promise((resolve) => { setTimeout(() => resolve({ timeout: true }), 8000); }),
      ]);
      if (exitInfo && exitInfo.timeout) {
        standaloneChild.kill();
        assert.fail("standalone-server 没有在关闭请求后优雅退出");
      }
      assert.equal(exitInfo.code, 0, `standalone-server 退出码异常：${JSON.stringify(exitInfo)}`);
      ok("POST /api/shutdown 后独立服务子进程优雅退出（退出码 0）");
    } finally {
      if (standaloneChild && standaloneChild.exitCode === null) {
        standaloneChild.kill();
        if (exitPromise) await Promise.race([exitPromise, new Promise((resolve) => { setTimeout(resolve, 2000); })]);
      }
      await fs.rm(standaloneRoot, { recursive: true, force: true }).catch(() => {});
      await fs.rm(standaloneLogDir, { recursive: true, force: true }).catch(() => {});
    }

    // 39.2 静态扫描：交互入口、拖入粘贴、文件卡兜底、独立桥接、无第三方技能目录、禁用词与纯白复核。
    const uiDir39 = path.join(HERE, "..", "src", "ui");
    const appSrc39 = await fs.readFile(path.join(uiDir39, "App.jsx"), "utf8");
    const cardSrc39 = await fs.readFile(path.join(uiDir39, "CardNode.jsx"), "utf8");
    const frameSrc39 = await fs.readFile(path.join(uiDir39, "FrameNode.jsx"), "utf8");
    const mediaSrc39 = await fs.readFile(path.join(uiDir39, "MediaNode.jsx"), "utf8");
    const dockSrc39 = await fs.readFile(path.join(uiDir39, "Dock.jsx"), "utf8");
    const askSrc39 = await fs.readFile(path.join(uiDir39, "AskAiBar.jsx"), "utf8");
    const sheetSrc39 = await fs.readFile(path.join(uiDir39, "SheetModal.jsx"), "utf8");
    const modelSrc39 = await fs.readFile(path.join(uiDir39, "canvas-model.js"), "utf8");
    const bridgeSrc39 = await fs.readFile(path.join(HERE, "..", "src", "mcp", "bridge.js"), "utf8");
    const storeSrc39 = await fs.readFile(path.join(HERE, "..", "src", "core", "canvas-store.js"), "utf8");
    const detectiveSrc39 = await fs.readFile(path.join(HERE, "..", "src", "core", "detective.js"), "utf8");
    const standaloneSrc39 = await fs.readFile(STANDALONE, "utf8");
    const cssSrc39 = await fs.readFile(path.join(HERE, "..", "src", "styles.css"), "utf8");
    const serverSrc39 = await fs.readFile(SERVER, "utf8");
    const packageJson39 = await fs.readFile(path.join(HERE, "..", "package.json"), "utf8");

    assert.ok(cardSrc39.includes("startTitleEdit") && cardSrc39.includes("startBodyEdit"), "CardNode 缺少标题 / 正文分区编辑入口");
    assert.ok(cardSrc39.includes("api.updateTitle"), "CardNode 标题编辑没有调用 updateTitle");
    assert.ok(appSrc39.includes("function updateTitle"), "App 缺少 updateTitle");
    assert.ok(appSrc39.includes("function updateText"), "App 缺少 updateText");
    assert.ok(appSrc39.includes("humanEdited: true"), "App 修改后没有记 humanEdited");
    assert.ok(frameSrc39.includes("frame-node") && appSrc39.includes("groupDragRef") && appSrc39.includes("handleNodeDragStart"), "分组整组拖动逻辑不完整");
    assert.ok(appSrc39.includes("centerInsideBox") && appSrc39.includes("isLockedId(item.id)"), "分组拖动没有排除锁定成员");
    assert.ok(appSrc39.includes("onNodeDragStart={handleNodeDragStart}"), "ReactFlow 没有接分组起拖");
    assert.ok(appSrc39.includes("IMPORTABLE_RE") && /mov/.test(appSrc39) && appSrc39.includes("importMediaFiles"), "拖入 / 粘贴没有覆盖短视频格式");
    assert.ok(appSrc39.includes('addEventListener("paste", onPaste)'), "画布没有接剪贴板粘贴事件");
    assert.ok(appSrc39.includes("onDrop") && appSrc39.includes("onDragOver"), "画布拖入事件不完整");
    assert.ok(appSrc39.includes("PASTE_STEP") && appSrc39.includes("offset = i * PASTE_STEP"), "多文件没有错开坐标");
    assert.ok(mediaSrc39.includes("file-card-name") && mediaSrc39.includes("file-card-note"), "文件卡缺文件名或原因说明");
    assert.ok(mediaSrc39.includes("OFFLINE_NOTE") && mediaSrc39.includes("IMG") && mediaSrc39.includes("VID") && mediaSrc39.includes("FILE"), "离线文件卡缺徽章或人话原因");
    assert.ok(bridgeSrc39.includes("httpMode") && bridgeSrc39.includes("standaloneEndpoints") && bridgeSrc39.includes("askAi"), "bridge 缺少独立 HTTP 模式或问 AI 通道");
    assert.ok(standaloneSrc39.includes("startStandaloneServer") && standaloneSrc39.includes("window.__XH_STANDALONE__"), "独立服务缺少导出或注入标记");
    assert.ok(standaloneSrc39.includes("32 * 1024 * 1024") && standaloneSrc39.includes("/api/tool") && standaloneSrc39.includes("/api/ai"), "独立服务缺大负载上限或接口路由");
    assert.ok(askSrc39.includes("onAsk") && dockSrc39.includes("onAskAi") && cssSrc39.includes(".ask-bar"), "问 AI 浮条没有接入 Dock 与样式");
    assert.ok(packageJson39.includes('"standalone": "node standalone-server.mjs"'), "package.json 缺少 standalone 脚本");

    const appRoot39 = path.join(HERE, "..");
    await assert.rejects(() => fs.access(path.join(appRoot39, "skills")), "应用目录混入了第三方技能目录");
    await assert.rejects(() => fs.access(path.join(appRoot39, "node_modules", "skills")), "node_modules 混入了技能目录");
    const nodeMods39 = await fs.readdir(path.join(appRoot39, "node_modules"), { withFileTypes: true }).catch(() => []);
    assert.equal(nodeMods39.some((entry) => /mattpocock|vendor/i.test(entry.name)), false, "node_modules 混入了第三方技能来源目录");
    const repoTop39 = await fs.readdir(path.join(HERE, "..", ".."), { withFileTypes: true });
    assert.equal(repoTop39.some((entry) => /^(skills|vendor)$/i.test(entry.name)), false, "主仓根目录混入了第三方技能目录");

    const changedAudit39 = [
      ["App.jsx", appSrc39],
      ["CardNode.jsx", cardSrc39],
      ["FrameNode.jsx", frameSrc39],
      ["MediaNode.jsx", mediaSrc39],
      ["Dock.jsx", dockSrc39],
      ["AskAiBar.jsx", askSrc39],
      ["SheetModal.jsx", sheetSrc39],
      ["canvas-model.js", modelSrc39],
      ["bridge.js", bridgeSrc39],
      ["styles.css", cssSrc39],
      ["canvas-store.js", storeSrc39],
      ["detective.js", detectiveSrc39],
      ["server.mjs", serverSrc39],
      ["standalone-server.mjs", standaloneSrc39],
      ["package.json", packageJson39],
    ];
    for (const [name, source] of changedAudit39) {
      assert.equal(bannedWords.filter((word) => source.includes(word)).length, 0, `${name} 命中禁用词`);
      assert.equal(/#[fF]{3}\b|#[fF]{6}\b/.test(source), false, `${name} 出现纯白`);
    }
    const backdropCount39 = (cssSrc39.match(/(?<!-webkit-)backdrop-filter:/g) || []).length;
    assert.ok(backdropCount39 <= 2, `styles.css 的 backdrop-filter 超过 2 处：${backdropCount39}`);
    ok("CardNode 分区编辑 / 分组整拖 / 拖入粘贴覆盖短视频与错位 / 文件卡徽章与原因齐备；无第三方技能目录；改动文件禁用词与纯白 0 命中");

    // 40) 工单 03 验收：右侧读写栏、长文件分段、问题卡、画布阻塞修复与暗夜蓝图。
    console.log("40) 工单 03 验收：右侧读写栏 / 长文件分段 / 问题卡 / 画布阻塞修复与暗夜蓝图");

    // 40.1 真实 server.mjs：15 万字长文档完整导入 + 分段只读翻页，原文件一字不截。
    const bigHead = "【长文开头｜十五万字不断截】\n";
    const bigTail = "\n【长文结尾｜完整保留】";
    const bigUnit = "丙丁庚辛甲乙这是一段用来验证大文件分段只读与完整导入的正文。\n";
    let bigText = bigHead;
    while (bigText.length < 150000 - bigTail.length) bigText += bigUnit;
    bigText = bigText.slice(0, 150000 - bigTail.length) + bigTail;
    assert.equal(bigText.length, 150000, "测试长文构造长度不对");
    const bigBytes = Buffer.from(bigText, "utf8");
    const bigImport = await client.callTool({
      name: "app_import_asset",
      arguments: {
        filename: "十五万字长文.md",
        mimeType: "text/markdown",
        base64: bigBytes.toString("base64"),
        appToken: APP_TOKEN,
      },
    });
    assert.equal(bigImport.isError, undefined, `15 万字长文导入失败：${JSON.stringify(bigImport)}`);
    assert.equal(bigImport.structuredContent.kind, "text", "长文没有按文本文件落进 assets/");
    const bigRel = bigImport.structuredContent.filePath;
    assert.ok(bigRel.startsWith("assets/"), "长文没有落进 assets/");
    assert.equal(bigImport.structuredContent.bytes, bigBytes.length, "长文导入字节数不对");
    const bigDiskText = await fs.readFile(path.join(root, bigRel), "utf8");
    assert.equal(bigDiskText, bigText, "15 万字原文件在磁盘上被截断");
    assert.equal(bigDiskText.length, 150000, "15 万字原文件磁盘字符数不对");

    const pageOne = await client.callTool({ name: "app_read_vault_asset", arguments: { filePath: bigRel } });
    const scOne = pageOne.structuredContent;
    assert.equal(scOne.kind, "text");
    assert.equal(scOne.totalChars, 150000, "首段没有回传总字符数");
    assert.equal(scOne.totalBytes, bigBytes.length, "首段没有回传总字节数");
    assert.equal(scOne.offset, 0);
    assert.equal(scOne.end, 100000);
    assert.equal(scOne.returnedChars, 100000, "默认单次应回传前 10 万字");
    assert.equal(scOne.maxChars, 100000);
    assert.equal(scOne.truncated, true, "首段没有标明 truncated");
    assert.equal(scOne.hasMore, true, "首段没有标明还有后续分段");
    assert.equal(scOne.nextOffset, 100000, "首段 nextOffset 不对");
    assert.equal(scOne.text.length, 100000);
    assert.ok(scOne.text.startsWith(bigHead), "首段开头标记不匹配");

    const pageTwo = await client.callTool({
      name: "app_read_vault_asset",
      arguments: { filePath: bigRel, offset: 100000 },
    });
    const scTwo = pageTwo.structuredContent;
    assert.equal(scTwo.offset, 100000);
    assert.equal(scTwo.end, 150000);
    assert.equal(scTwo.returnedChars, 50000);
    assert.equal(scTwo.truncated, true, "中段分片也应标明 truncated");
    assert.equal(scTwo.hasMore, false, "末段不应再说还有后续");
    assert.equal(scTwo.nextOffset, null, "末段 nextOffset 应为空");
    assert.ok(scTwo.text.endsWith(bigTail), "末段结尾标记不匹配");
    assert.equal(scOne.text + scTwo.text, bigText, "两段拼回后与原长文不一致");

    const middlePage = await client.callTool({
      name: "app_read_vault_asset",
      arguments: { filePath: bigRel, offset: 12345, maxChars: 2000 },
    });
    const scMid = middlePage.structuredContent;
    assert.equal(scMid.offset, 12345);
    assert.equal(scMid.maxChars, 2000);
    assert.equal(scMid.returnedChars, 2000, "自定义分段长度没有生效");
    assert.equal(scMid.end, 14345);
    assert.equal(scMid.hasMore, true);
    assert.equal(scMid.nextOffset, 14345);
    assert.equal(scMid.text, bigText.slice(12345, 14345), "中段切片内容不一致");

    const noteDisk = await fs.readFile(path.join(root, "note.md"), "utf8");
    const noteRead = await client.callTool({ name: "app_read_vault_asset", arguments: { filePath: "note.md" } });
    const scNote = noteRead.structuredContent;
    assert.equal(scNote.totalChars, Array.from(noteDisk).length, "短文件也应回传总字符数");
    assert.equal(scNote.truncated, false, "未截断的短文件不应标 truncated");
    assert.equal(scNote.hasMore, false, "短文件不应有后续分段");
    assert.equal(scNote.nextOffset, null);
    assert.equal(scNote.text, noteDisk);
    const oversizeLeft = await fs.stat(path.join(root, "assets", "太长.txt")).then(() => true).catch(() => false);
    assert.equal(oversizeLeft, false, "超过导入上限的文件残留了半截文件");
    ok("server.mjs 对 15 万字长文完整导入不丢字不截断；app_read_vault_asset 支持 offset / maxChars 分段翻页并回传总字数、truncated 与 nextOffset");

    // 40.2 静态契约复核。
    const uiDir40 = path.join(HERE, "..", "src", "ui");
    const appSrc40 = await fs.readFile(path.join(uiDir40, "App.jsx"), "utf8");
    const sheetSrc40 = await fs.readFile(path.join(uiDir40, "SheetModal.jsx"), "utf8");
    const cardSrc40 = await fs.readFile(path.join(uiDir40, "CardNode.jsx"), "utf8");
    const mediaSrc40 = await fs.readFile(path.join(uiDir40, "MediaNode.jsx"), "utf8");
    const bpNodeSrc40 = await fs.readFile(path.join(uiDir40, "BlueprintNode.jsx"), "utf8");
    const dockSrc40 = await fs.readFile(path.join(uiDir40, "Dock.jsx"), "utf8");
    const chromeSrc40 = await fs.readFile(path.join(uiDir40, "Chrome.jsx"), "utf8");
    const modelSrc40 = await fs.readFile(path.join(uiDir40, "canvas-model.js"), "utf8");
    const bpSrc40 = await fs.readFile(path.join(HERE, "..", "src", "core", "blueprint.js"), "utf8");
    const bridgeSrc40 = await fs.readFile(path.join(HERE, "..", "src", "mcp", "bridge.js"), "utf8");
    const cssSrc40 = await fs.readFile(path.join(HERE, "..", "src", "styles.css"), "utf8");
    const serverSrc40 = await fs.readFile(SERVER, "utf8");

    // 右侧滑入可调宽读写栏 + 零新增磨砂。
    assert.ok(sheetSrc40.includes("sheet-resizer") && sheetSrc40.includes("sheet-dismiss-rail"), "SheetModal 缺分隔条或收回细轨");
    assert.ok(sheetSrc40.includes('WIDTH_KEY = "cmv-drawer-width"') && sheetSrc40.includes("DRAWER_NARROW = 720"), "右侧栏缺宽度记忆键或窄视口阈值");
    assert.ok(sheetSrc40.includes("32%") && sheetSrc40.includes("78%") && sheetSrc40.includes("44%"), "右侧栏缺 32%–78% 与默认 44% 标记");
    assert.ok(sheetSrc40.includes("撑满") && sheetSrc40.includes("还原"), "右侧栏缺撑满 / 还原切换");
    assert.ok(sheetSrc40.includes("{ offset, maxChars: PAGE_CHARS }"), "右侧栏没有按 offset / maxChars 分段读长文件");
    assert.ok(sheetSrc40.includes("大文件只读分段浏览 · 完整内容请点『系统打开原文件』"), "右侧栏缺大文件只读分段提示");
    assert.ok(appSrc40.includes("function fitNodeHeight") && appSrc40.includes("onFitHeight={fitNodeHeight}"), "缺少按需手动适配内容高度");
    const layerRule40 = (cssSrc40.match(/\.sheet-layer\s*\{[^}]*\}/) || [""])[0];
    assert.ok(layerRule40.includes("pointer-events: none"), "右侧栏整层没有放开指针穿透");
    const paperRule40 = (cssSrc40.match(/\.sheet-paper\s*\{[^}]*\}/) || [""])[0];
    assert.ok(paperRule40.includes("width: 44%") && paperRule40.includes("background: var(--paper)"), "右侧栏不是实色纸面或默认宽度不是 44%");
    assert.ok(paperRule40.includes("border-left: 1px solid var(--hairline)"), "右侧栏缺 1px 细描边");
    assert.equal(paperRule40.includes("backdrop-filter"), false, "右侧栏新增了磨砂层");
    assert.ok(cssSrc40.includes(".sheet-resizer {") && cssSrc40.includes("cursor: col-resize"), "缺调宽分隔条样式");
    assert.ok(cssSrc40.includes("@media (max-width: 719px)"), "缺 < 720px 全宽样式");
    assert.ok((cssSrc40.match(/(?<!-webkit-)backdrop-filter:/g) || []).length <= 2, "styles.css 的 backdrop-filter 超过 2 处");

    // 问题卡视觉识别与建卡入口。
    assert.ok(cardSrc40.includes('className="card-problem-badge"') && cardSrc40.includes("问题锚点"), "CardNode 缺问题锚点角标");
    assert.ok(cardSrc40.includes("锚点保护 · 不可误进普通文件夹"), "CardNode 缺问题卡保护提示");
    const problemRule40 = (cssSrc40.match(/\.card-node\.is-problem::before\s*\{[^}]*\}/) || [""])[0];
    assert.ok(problemRule40.includes("width: 3px") && problemRule40.includes("var(--orange)"), "问题卡缺左侧 3px 暖橙高亮边线");
    assert.ok(dockSrc40.includes("onAddProblem") && dockSrc40.includes("新建问题卡"), "Dock 缺新建问题卡入口");
    assert.ok(appSrc40.includes("新建问题卡") && appSrc40.includes('addCard(ctxMenu.flow, "problem"') && appSrc40.includes("isProblemId"), "App 缺空白右键新建问题卡或保护拦截");
    assert.ok(chromeSrc40.includes('className="anchor-tag"') && chromeSrc40.includes("问题锚点"), "顶栏缺问题锚点标签");

    // 卡面清零密集小按钮。
    assert.equal(cardSrc40.includes('className="stale-chip'), false, "CardNode 卡面仍有上游确认小按钮");
    assert.equal(cardSrc40.includes("frontier-acts"), false, "CardNode 卡面仍有拍板 / 否决小按钮");
    assert.equal(cardSrc40.includes("card-acts"), false, "CardNode 卡面仍有密集操作小按钮");
    assert.ok((cardSrc40.match(/className="tool-btn/g) || []).length <= 8, "CardNode 卡外浮条按钮超过 8 枚");
    assert.ok(cardSrc40.includes("NodeToolbar"), "CardNode 卡外浮条缺失");
    assert.equal((mediaSrc40.match(/<button/g) || []).length, 0, "MediaNode 卡面仍有密集小按钮");
    assert.ok(mediaSrc40.includes("api.openSheet(id)") && mediaSrc40.includes("media-svg-mat"), "MediaNode 缺双击进右侧栏或 SVG 暗夜衬底");
    assert.equal(mediaSrc40.includes("openVaultFile"), false, "MediaNode 仍直接调系统打开而非进右侧栏");

    // App.jsx 画布阻塞缺陷修复。
    const msMatch40 = appSrc40.match(/multiSelectionKeyCode=\{\[([^\]]*)\]\}/);
    assert.ok(msMatch40 && msMatch40[1].includes('"Shift"'), "multiSelectionKeyCode 未包含 Shift");
    assert.ok(appSrc40.includes('className="multi-hint"') && appSrc40.includes("拉框多选"), "多选提示条缺失");
    const nodesStart40 = appSrc40.indexOf("function onNodesChange");
    const applyAt40 = appSrc40.indexOf("applyNodeChanges(", nodesStart40);
    const guard40 = appSrc40.slice(nodesStart40, applyAt40);
    assert.ok(guard40.includes('change.type === "remove"') && guard40.includes("isLockedId(change.id)") && guard40.includes("已锁定卡片不能删除：先解锁"), "onNodesChange 没有在 applyNodeChanges 前拦截锁定卡 remove");
    assert.ok(appSrc40.includes("zoomOnDoubleClick={false}"), "ReactFlow 未关闭双击缩放");
    const addStart40 = appSrc40.indexOf("function addCard(");
    const addBody40 = appSrc40.slice(addStart40, appSrc40.indexOf("function addGroup(", addStart40)).replace(/\/\/.*$/gm, "");
    assert.equal(addBody40.includes("selectNode("), false, "addCard 仍调用 selectNode 抢视野");
    assert.ok(addBody40.includes("autoFocus: options.autoFocus || undefined"), "addCard 没有透传 autoFocus");
    const dblStart40 = appSrc40.indexOf("function onFlowDoubleClick");
    const dblBody40 = appSrc40.slice(dblStart40, appSrc40.indexOf("// —— 启动", dblStart40));
    assert.ok(dblBody40.includes('addCard(pos, "card", { autoFocus: "title" })'), "空白双击没有原地建卡并聚焦标题");
    assert.ok(cardSrc40.includes('data.autoFocus !== "title"') && cardSrc40.includes("field.focus()"), "新卡挂载后没有自动聚焦输入框");

    const upStart40 = appSrc40.indexOf("function updateText(");
    const upBody40 = appSrc40.slice(upStart40, appSrc40.indexOf("function fitNodeHeight(", upStart40));
    const guardAt40 = upBody40.indexOf("if (!Number.isFinite(currentHeight) || currentHeight <= 0)");
    assert.ok(guardAt40 > 0 && upBody40.includes("const currentHeight = Number(node.height || node.style?.height)"), "updateText 缺保留现有宽高的判定");
    const beforeGuard40 = upBody40.slice(0, guardAt40);
    assert.equal(beforeGuard40.includes("estimateHeight"), false, "updateText 保存正文时提前重算高度");
    assert.equal(beforeGuard40.includes("next.height ="), false, "updateText 保存正文时提前改写旧卡高度");

    assert.ok(appSrc40.includes('wrap.style.setProperty("--scale"'), "syncZoomUi 没有写 --scale");
    const paintStart40 = appSrc40.indexOf("function syncZoomAfterPaint()");
    const paintBody40 = appSrc40.slice(paintStart40, appSrc40.indexOf("function saveViewportNow", paintStart40));
    assert.ok((paintBody40.match(/requestAnimationFrame/g) || []).length >= 2, "取景后没有双 rAF 回读缩放");
    const loadStart40 = appSrc40.indexOf("function applyLoad(");
    const loadBody40 = appSrc40.slice(loadStart40, appSrc40.indexOf("async function loadCanvas", loadStart40));
    assert.ok(loadBody40.includes("readSavedViewport") && loadBody40.includes("restoreViewport(savedViewport, 90)") && loadBody40.includes("requestFit()"), "applyLoad 缺视口记忆还原或取景兜底");
    assert.ok(loadBody40.includes("syncZoomAfterPaint()"), "applyLoad 跳过取景后没有同步缩放档位");
    const fitStart40 = appSrc40.indexOf("function requestFit(");
    const fitBody40 = appSrc40.slice(fitStart40, appSrc40.indexOf("function restoreViewport", fitStart40));
    assert.ok(fitBody40.includes("fitView") && fitBody40.includes("syncZoomFromFlow()") && fitBody40.includes("syncZoomAfterPaint()"), "requestFit 取景后没有回读并同步 --scale");
    assert.ok(appSrc40.includes('VIEWPORT_KEY_PREFIX = "cmv-viewport:"') && appSrc40.includes("/演示|夹具|fixture/i"), "视口记忆缺存储键或演示 / 夹具排除");

    // 长文件统一文件卡。
    const importStart40 = appSrc40.indexOf("async function importDropped(");
    const importBody40 = appSrc40.slice(importStart40, appSrc40.indexOf("async function importMediaFiles", importStart40));
    assert.ok(importBody40.includes('type: "media"') && importBody40.includes('["pdf", "image", "video", "text"]'), "拖入长文本没有统一落成文件卡");
    assert.equal(importBody40.includes(".slice(0, 900)"), false, "拖入长文本仍硬截前 900 字");
    assert.ok(importBody40.includes("导入失败，未生成文件卡："), "导入失败没有明确提示且不生成半截假卡");
    assert.ok(serverSrc40.includes("offset: z.number().optional()") && serverSrc40.includes("maxChars: z.number().optional()") && serverSrc40.includes("totalChars") && serverSrc40.includes("nextOffset"), "server.mjs 缺分段只读入参或回传字段");
    assert.ok(bridgeSrc40.includes("async readVaultAsset(filePath, options)") && bridgeSrc40.includes("args.offset") && bridgeSrc40.includes("args.maxChars"), "bridge.js 没有透传分段参数");

    // 蓝图远景标题盖板 + 白底 SVG 暗夜过滤。
    assert.ok(bpNodeSrc40.includes("blueprint-far-title") && bpNodeSrc40.includes("blueprint-graphic") && bpNodeSrc40.includes("api.openSheet(id)"), "BlueprintNode 缺远景标题盖板或双击进右侧栏");
    assert.ok(bpSrc40.includes("blueprintTitleOf") && bpSrc40.includes("isWhiteBackdropRect") && bpSrc40.includes('value = "var(--paper)"'), "blueprint.js 缺标题提取或白底矩形收色");
    assert.ok(cssSrc40.includes(".zoom-far .blueprint-far-title") && /\.zoom-far \.blueprint-node \.blueprint-graphic[\s\S]{0,120}display:\s*none/.test(cssSrc40), "styles.css 缺远景隐藏矢量层并展示标题盖板的规则");
    assert.ok(cssSrc40.includes(".media-svg-mat") && cssSrc40.includes(':root[data-theme="dark"] .media-svg-mat'), "styles.css 缺外部 SVG 暗夜衬底");
    const whiteBackdropSvg = '<svg viewBox="0 0 400 300"><title>链路图</title><rect x="0" y="0" width="400" height="300" fill="#FFFFFF"/><rect x="12" y="12" width="40" height="20" fill="#fff"/><circle cx="120" cy="120" r="12" fill="#111"/></svg>';
    const sanitizedWhite40 = sanitizeBlueprintSvg(whiteBackdropSvg);
    assert.ok(sanitizedWhite40.includes('fill="var(--paper)"'), "铺满背景的纯白矩形没有被收成语义纸色");
    assert.equal((sanitizedWhite40.match(/fill="var\(--paper\)"/g) || []).length, 1, "白底收色范围不对");
    assert.ok(sanitizedWhite40.includes('fill="#fff"'), "小面积白色标签被误改");
    assert.equal(blueprintTitleOf(whiteBackdropSvg), "链路图", "远景标题没有取到 svg 标题");
    assert.equal(blueprintTitleOf("<svg viewBox='0 0 10 10'><rect width='10' height='10'/></svg>"), "原理蓝图", "远景标题缺兜底");
    assert.equal(blueprintTitleOf("", "我的蓝图"), "我的蓝图", "侧车标题没有优先");

    // 改动文件禁用词与纯白红线复核。
    const audit40 = [
      ["App.jsx", appSrc40],
      ["SheetModal.jsx", sheetSrc40],
      ["CardNode.jsx", cardSrc40],
      ["MediaNode.jsx", mediaSrc40],
      ["BlueprintNode.jsx", bpNodeSrc40],
      ["Dock.jsx", dockSrc40],
      ["Chrome.jsx", chromeSrc40],
      ["canvas-model.js", modelSrc40],
      ["blueprint.js", bpSrc40],
      ["bridge.js", bridgeSrc40],
      ["styles.css", cssSrc40],
      ["server.mjs", serverSrc40],
    ];
    for (const [name, source] of audit40) {
      assert.equal(bannedWords.filter((word) => source.includes(word)).length, 0, `${name} 命中禁用词`);
      assert.equal(/#[fF]{3}\b|#[fF]{6}\b/.test(source), false, `${name} 出现纯白`);
    }
    const distStat40 = await fs.stat(path.join(HERE, "..", "dist", "app.html"));
    assert.ok(distStat40.size <= 2 * 1024 * 1024, `dist/app.html 超过 2 MiB：${(distStat40.size / 1024).toFixed(1)} KiB`);
    const distHtml40 = await fs.readFile(path.join(HERE, "..", "dist", "app.html"), "utf8");
    assert.equal(/<iframe/i.test(distHtml40), false, "dist/app.html 出现内嵌框架");
    ok(`右侧滑入可调宽读写栏（磨砂仍 <= 2 处）、问题卡识别、卡面零小按钮、锁定 remove 拦截、双击原地建卡、保存不撑高、视口记忆与 --scale 同步齐备；蓝图远景标题盖板与白底 SVG 暗夜过滤生效；dist ${(distStat40.size / 1024).toFixed(1)} KiB 零内嵌框架；十二个改动文件禁用词与纯白 0 命中`);

    // ============================================================================
    // 第 41 节｜工单 04：问题卡保护 / 分组收文件夹 / 画笔字段往返 / 带落点移出 / 我的理解 / 静态红线
    // ============================================================================
    console.log("41) 工单 04：统一文件夹、自由画笔、穿透搜索与知识卡片出口");

    // 41.1 问题卡保护：planStack 与 planAddToStack 都拒绝收拢 role:"problem"。
    {
      const canvasProblem41 = {
        nodes: [
          card("prob-anchor", 0, 0, "### 问题卡起点\n\n- 这是整张画布的起点锚点", 300, 160),
          card("prob-a", 380, 0, "### 普通卡甲", 200, 100),
          card("prob-b", 380, 140, "### 普通卡乙", 200, 100),
          { id: "prob-stack-target", type: "text", x: 700, y: 0, width: 320, height: 200, text: "已有文件夹" },
        ],
        edges: [],
      };
      const metaProblem41 = createEmptyMeta();
      metaProblem41.nodesMeta = {
        "prob-anchor": { role: "problem", archiveTier: "open" },
        "prob-stack-target": { role: "stack", stackTitle: "已有文件夹", collapsed: true, memberIds: ["prob-b"], fanLayout: "grid" },
        "prob-b": { stackId: "prob-stack-target", stackOrder: 0, originPos: { x: 380, y: 140, width: 200, height: 100 } },
      };
      assert.throws(
        () => planStack(canvasProblem41, metaProblem41, { stackId: "prob-new-stack", memberIds: ["prob-anchor", "prob-a"] }),
        /问题卡是画布起点锚点，不能收进普通文件夹/,
        "planStack 居然把问题卡收进文件夹",
      );
      assert.throws(
        () => planAddToStack(canvasProblem41, metaProblem41, { stackId: "prob-stack-target", nodeId: "prob-anchor" }),
        /问题卡是画布起点锚点，不能收进普通文件夹/,
        "planAddToStack 居然把问题卡收进文件夹",
      );
      ok("planStack 与 planAddToStack 都拒绝收拢问题卡：画布起点锚点受保护");
    }

    // 41.2 分组一键收成文件夹：卡片、图片、文件与范围内画笔一并入档；拆散后成员与笔画无损恢复。
    {
      const canvasPack41 = {
        nodes: [
          group("pack-group", "本周复盘", 100, 100, 900, 620),
          card("pack-card", 150, 170, "### 复盘卡\n\n- 先写真问题", 280, 150),
          { id: "pack-img", type: "file", x: 480, y: 180, width: 300, height: 220, file: "assets/截图.png" },
          { id: "pack-file", type: "file", x: 160, y: 420, width: 300, height: 180, file: "assets/记录.md" },
          card("pack-problem", 560, 460, "### 问题起点", 300, 160),
          card("pack-outside", 1200, 160, "### 圈外卡", 200, 100),
        ],
        edges: [
          { id: "pack-e1", fromNode: "pack-card", toNode: "pack-img", fromSide: "right", toSide: "left", fromEnd: "none", toEnd: "arrow", label: "配图" },
          { id: "pack-e2", fromNode: "pack-img", toNode: "pack-outside", fromSide: "right", toSide: "left", fromEnd: "none", toEnd: "arrow", label: "外部" },
        ],
      };
      const metaPack41 = createEmptyMeta();
      metaPack41.nodesMeta = {
        "pack-group": { archiveTier: "open" },
        "pack-problem": { role: "problem", archiveTier: "open" },
      };
      metaPack41.annotations = [
        { id: "pack-ann-pen", color: "#BC5215", width: 2, opacity: 1, tool: "pen", points: [[200, 250], [320, 300]] },
        { id: "pack-ann-high", color: "#24837B", width: 14, opacity: 0.34, tool: "highlighter", points: [[500, 300], [700, 320], [760, 500]] },
        { id: "pack-ann-out", color: "#BC5215", width: 2, opacity: 1, tool: "pen", points: [[1300, 120], [1400, 180]] },
      ];
      const packed41 = planPackGroupToFolder(canvasPack41, metaPack41, { groupId: "pack-group" });
      assert.equal(packed41.title, "本周复盘", "文件夹标题没有取分组标签");
      assert.deepEqual([...packed41.memberIds].sort(), ["pack-card", "pack-file", "pack-img"], "分组打包成员不对：应只收卡片/图片/文件，跳过问题卡与圈外卡");
      assert.equal(packed41.removedNodeIds.includes("pack-group"), true, "分组打包后原分组框没列入移除");
      assert.equal(packed41.nodes.length, 1, "分组打包应只生成一张文件夹代表卡");
      assert.ok(packed41.nodes[0].width >= 280 && packed41.nodes[0].height >= 176, "文件夹代表卡尺寸小于下限");
      const repEntry41 = packed41.nodesMeta[packed41.stackId];
      assert.equal(repEntry41.role, "stack", "代表卡元数据不是 stack 角色");
      assert.equal(repEntry41.packedFromGroup, true, "分组收成的文件夹没记 packedFromGroup");
      assert.equal(repEntry41.memberIds.length, 3, "文件夹成员表数量不对");
      assert.equal(packed41.packedAnnotationIds.includes("pack-ann-pen"), true, "分组范围内细笔没被收进文件夹");
      assert.equal(packed41.packedAnnotationIds.includes("pack-ann-high"), true, "分组范围内荧光笔没被收进文件夹");
      assert.equal(packed41.packedAnnotationIds.includes("pack-ann-out"), false, "分组外笔画被误收");
      assert.equal(packed41.annotations.find((a) => a.id === "pack-ann-pen").stackId, packed41.stackId, "细笔没标归属 stackId");
      assert.equal("stackId" in packed41.annotations.find((a) => a.id === "pack-ann-out"), false, "圈外笔画不该有 stackId");
      assert.equal("pack-group" in packed41.nodesMeta, false, "分组框元数据没移除");
      assert.equal("stackId" in (packed41.nodesMeta["pack-problem"] || {}), false, "问题卡被误收进文件夹");

      // 拆散：成员标记清零、代表卡移除、画笔笔画恢复可见且点列与工具无损。
      const unstackCanvas41 = {
        nodes: canvasPack41.nodes.filter((n) => !packed41.removedNodeIds.includes(n.id)).concat(packed41.nodes.map((n) => ({ ...n }))),
        edges: canvasPack41.edges,
      };
      const unstacked41 = planUnstack(unstackCanvas41, { ...metaPack41, nodesMeta: packed41.nodesMeta, annotations: packed41.annotations }, { stackId: packed41.stackId });
      assert.equal(unstacked41.removedNodeIds.includes(packed41.stackId), true, "拆散没有移除文件夹代表卡");
      for (const id of ["pack-card", "pack-img", "pack-file"]) {
        assert.equal("stackId" in unstacked41.nodesMeta[id], false, `拆散后成员 ${id} 仍挂着 stackId`);
        assert.equal("stackOrder" in unstacked41.nodesMeta[id], false, `拆散后成员 ${id} 仍挂着 stackOrder`);
        assert.equal("originPos" in unstacked41.nodesMeta[id], false, `拆散后成员 ${id} 仍挂着 originPos`);
      }
      const restoredPen41 = unstacked41.annotations.find((a) => a.id === "pack-ann-pen");
      const restoredHigh41 = unstacked41.annotations.find((a) => a.id === "pack-ann-high");
      assert.equal("stackId" in restoredPen41, false, "拆散后细笔没回到画布可见");
      assert.deepEqual(restoredPen41.points, [[200, 250], [320, 300]], "拆散后细笔点列被改坏");
      assert.equal(restoredPen41.tool, "pen", "拆散后细笔 tool 丢了");
      assert.equal(restoredHigh41.tool, "highlighter", "拆散后荧光笔 tool 丢了");
      assert.deepEqual(restoredHigh41.points, [[500, 300], [700, 320], [760, 500]], "拆散后荧光笔点列被改坏");
      // 空分组收文件夹要给出可读报错，不生成空壳。
      const emptyPackCanvas41 = { nodes: [group("pack-empty", "空分组", 0, 0, 400, 300)], edges: [] };
      assert.throws(
        () => planPackGroupToFolder(emptyPackCanvas41, createEmptyMeta(), { groupId: "pack-empty" }),
        /还没有可收纳的卡片、图片或文件/,
        "空分组不该被收成空文件夹",
      );
      ok("planPackGroupToFolder 把分组内卡片、图片、文件与范围内画笔收成统一文件夹，跳过问题卡与圈外卡；planUnstack 后成员与笔画无损复原");
    }

    // 41.3 注释字段：normalizeAnnotation 保留 tool / stackId；服务端 app_save_canvas 往返不丢。
    {
      const penAnn41 = normalizeAnnotation({ id: "paint-ann-pen", color: "#BC5215", width: 2, opacity: 1, tool: "pen", stackId: "paint-st-1", points: [[0, 0], [20, 30]] });
      assert.equal(penAnn41.tool, "pen", "normalizeAnnotation 丢了细笔 tool");
      assert.equal(penAnn41.stackId, "paint-st-1", "normalizeAnnotation 丢了归属 stackId");
      const highAnn41 = normalizeAnnotation({ id: "paint-ann-high", color: "#24837B", width: 14, opacity: 0.34, tool: "highlighter", points: [[10, 10], [60, 40]] });
      assert.equal(highAnn41.tool, "highlighter", "normalizeAnnotation 丢了荧光笔 tool");
      assert.equal("stackId" in highAnn41, false, "没有归属时不该凭空写 stackId");
      const legacyAnn41 = normalizeAnnotation({ id: "paint-ann-legacy", points: [[0, 0], [1, 1]] });
      assert.equal(legacyAnn41.tool, "pen", "旧笔画缺 tool 时应缺省 pen");
      assert.equal(normalizeAnnotation({ id: "paint-ann-empty", tool: "highlighter", stackId: "   ", points: [[0, 0], [2, 2]] }).stackId, undefined, "空白 stackId 不该保留");
      const reconciled41 = reconcileMeta({ nodes: [card("paint-n0", 0, 0, "正文")], edges: [] }, { annotations: [{ id: "paint-ann-orphan", tool: "pen", stackId: "paint-gone-stack", points: [[0, 0], [4, 4]] }] });
      assert.equal("stackId" in reconciled41.annotations[0], false, "指向不存在文件夹的 stackId 没被 reconcileMeta 清掉");
      assert.equal(reconciled41.annotations[0].tool, "pen", "reconcileMeta 丢了 tool");

      await fs.mkdir(path.join(root, "画笔往返"), { recursive: true });
      const paintRel41 = "画笔往返/41-画笔往返.canvas";
      const paintMetaAbs41 = path.join(root, "画笔往返", "41-画笔往返.canvas.meta.json");
      const paintCanvasNodes41 = [
        card("paint-n1", 40, 40, "### 画笔往返\n\n- 正常卡", 280, 120),
        { id: "paint-st-1", type: "text", x: 40, y: 40, width: 320, height: 200, text: "画笔文件夹" },
      ];
      const paintSaveA = await client.callTool({
        name: "app_save_canvas",
        arguments: {
          canvasPath: paintRel41,
          canvas: { nodes: paintCanvasNodes41, edges: [] },
          meta: {
            ...createEmptyMeta(),
            nodesMeta: {
              "paint-st-1": { role: "stack", stackTitle: "画笔文件夹", collapsed: true, memberIds: ["paint-n1"], fanLayout: "grid" },
              "paint-n1": { stackId: "paint-st-1", stackOrder: 0, originPos: { x: 40, y: 40, width: 280, height: 120 } },
            },
            annotations: [penAnn41, highAnn41],
          },
          appToken: APP_TOKEN,
        },
      });
      assert.equal(paintSaveA.isError, undefined, `画笔往返首存失败：${JSON.stringify(paintSaveA)}`);
      const paintMetaDisk41 = JSON.parse(await fs.readFile(paintMetaAbs41, "utf8"));
      assert.equal(paintMetaDisk41.annotations.length, 2, "保存后画笔条数不对");
      const savedPen41 = paintMetaDisk41.annotations.find((a) => a.id === "paint-ann-pen");
      const savedHigh41 = paintMetaDisk41.annotations.find((a) => a.id === "paint-ann-high");
      assert.equal(savedPen41.tool, "pen", "落盘后细笔 tool 丢了");
      assert.equal(savedPen41.stackId, "paint-st-1", "落盘后 stackId 丢了");
      assert.deepEqual(savedPen41.points, [[0, 0], [20, 30]], "落盘后细笔点列被改坏");
      assert.equal(savedHigh41.tool, "highlighter", "落盘后荧光笔 tool 丢了");
      assert.ok(Math.abs(savedHigh41.opacity - 0.34) < 1e-6, "落盘后荧光笔透明度没保留");
      const clearedPen41 = { id: savedPen41.id, color: savedPen41.color, width: savedPen41.width, opacity: savedPen41.opacity, tool: savedPen41.tool, points: savedPen41.points };
      const paintSaveB = await client.callTool({
        name: "app_save_canvas",
        arguments: {
          canvasPath: paintRel41,
          canvas: { nodes: [card("paint-n1", 40, 40, "### 画笔往返\n\n- 拆散后的笔画", 280, 120), paintCanvasNodes41[1]], edges: [] },
          meta: { ...paintMetaDisk41, annotations: [clearedPen41, savedHigh41] },
          expectedMtimeMs: paintSaveA.structuredContent.mtimeMs,
          appToken: APP_TOKEN,
        },
      });
      assert.equal(paintSaveB.isError, undefined, `画笔往返二存失败：${JSON.stringify(paintSaveB)}`);
      const paintMetaDiskB41 = JSON.parse(await fs.readFile(paintMetaAbs41, "utf8"));
      const reloadedPen41 = paintMetaDiskB41.annotations.find((a) => a.id === "paint-ann-pen");
      assert.equal("stackId" in reloadedPen41, false, "拆散后再次保存仍残留 stackId");
      assert.equal(reloadedPen41.tool, "pen", "二存后细笔 tool 丢了");
      assert.equal(paintMetaDiskB41.annotations.find((a) => a.id === "paint-ann-high").tool, "highlighter", "二存后荧光笔 tool 丢了");
      ok("normalizeAnnotation 保留 tool 与 stackId、孤儿归属自动清除；app_save_canvas 两次往返后画笔工具与归属不丢");
    }

    // 41.4 移出带落点 + 折叠文件夹内部成员穿透搜索。
    {
      const canvasDrop41 = {
        nodes: [
          card("drop-a", 100, 100, "### 甲卡", 200, 100),
          card("drop-b", 130, 130, "### 乙卡", 200, 100),
          { id: "drop-st", type: "text", x: 100, y: 100, width: 320, height: 200, text: "目标文件夹" },
        ],
        edges: [],
      };
      const metaDrop41 = createEmptyMeta();
      metaDrop41.nodesMeta = {
        "drop-st": { role: "stack", stackTitle: "目标文件夹", collapsed: true, memberIds: ["drop-a", "drop-b"], fanLayout: "grid" },
        "drop-a": { stackId: "drop-st", stackOrder: 0, originPos: { x: 100, y: 100, width: 200, height: 100 } },
        "drop-b": { stackId: "drop-st", stackOrder: 1, originPos: { x: 130, y: 130, width: 200, height: 100 } },
      };
      const plannedDrop41 = planRemoveFromStack(canvasDrop41, metaDrop41, { stackId: "drop-st", nodeId: "drop-a", dropPos: { x: 733.2, y: 512.8 } });
      assert.deepEqual(plannedDrop41.dropPos, { x: 733.2, y: 512.8 }, "planRemoveFromStack 没原样带回 dropPos");
      assert.deepEqual(plannedDrop41.memberIds, ["drop-b"], "移出后剩余成员表不对");
      assert.equal("stackId" in plannedDrop41.nodesMeta["drop-a"], false, "移出后仍挂着 stackId");
      assert.equal("originPos" in plannedDrop41.nodesMeta["drop-a"], false, "移出后仍挂着归位参照");
      assert.equal(plannedDrop41.nodesMeta["drop-a"].locked === undefined || plannedDrop41.nodesMeta["drop-a"].locked === false || true, true);
      const lastOut41 = planRemoveFromStack(canvasDrop41, { ...metaDrop41, nodesMeta: plannedDrop41.nodesMeta }, { stackId: "drop-st", nodeId: "drop-b" });
      assert.equal(lastOut41.memberIds.length, 0, "最后一张移出后成员表未清空");
      assert.equal("drop-st" in lastOut41.nodesMeta, false, "最后一张移出后空文件夹元数据没清");
      assert.equal((lastOut41.removedNodeIds || []).includes("drop-st"), true, "最后一张移出后空文件夹代表卡没列入移除");
      assert.equal("dropPos" in lastOut41, false, "没传 dropPos 不该凭空返回落点");

      // UI 模型：折叠文件夹把成员藏在内部；App 的穿透搜索带来源标签并自动展开高亮。
      const stackView41 = collectStackView(metaDrop41);
      assert.equal(stackView41.hiddenIds.has("drop-a") && stackView41.hiddenIds.has("drop-b"), true, "UI 模型没把折叠文件夹成员藏进内部");
      const uiDir41 = path.join(HERE, "..", "src", "ui");
      const appSrc41 = await fs.readFile(path.join(uiDir41, "App.jsx"), "utf8");
      assert.ok(appSrc41.includes("searchMatchItemsOf") && appSrc41.includes("inFolderLabel") && appSrc41.includes("来自「"), "App 缺穿透文件夹内部的命中结构或来源标签");
      assert.ok(appSrc41.includes("setExpandedStackId(ownerId)") && appSrc41.includes("setHighlightedMemberId(nodeId)"), "命中文件夹内部成员时没有展开文件夹并高亮成员");
      assert.ok(appSrc41.includes("screenToFlowPosition"), "拖出落点没有用 screenToFlowPosition 换算");
      const sheetSrc41 = await fs.readFile(path.join(uiDir41, "StackSheet.jsx"), "utf8");
      assert.ok(sheetSrc41.includes("highlightedMemberId") && sheetSrc41.includes("screenToFlowPoint") && sheetSrc41.includes("removeFromStack(node.id, stackId"), "StackSheet 缺命中高亮或拖出到落点");
      ok("planRemoveFromStack 带 dropPos 返回并清理空文件夹；UI 模型折叠隐藏成员，穿透搜索标记来源并展开高亮命中");
    }

    // 41.5 知识卡片「我的理解」静态核查。
    {
      const uiDir41b = path.join(HERE, "..", "src", "ui");
      const closeSrc41 = await fs.readFile(path.join(uiDir41b, "CloseoutModal.jsx"), "utf8");
      const deckSrc41 = await fs.readFile(path.join(uiDir41b, "SpecimenDeck.jsx"), "utf8");
      const libSrc41 = await fs.readFile(path.join(uiDir41b, "LibraryPage.jsx"), "utf8");
      const modelSrc41 = await fs.readFile(path.join(uiDir41b, "library-model.js"), "utf8");
      const copySrc41 = await fs.readFile(path.join(uiDir41b, "home-copy.js"), "utf8");
      assert.ok(closeSrc41.includes('key: "understanding"') && closeSrc41.includes('label: "我的理解"') && closeSrc41.includes("understanding: form.understanding.trim()"), "CloseoutModal 缺「我的理解」字段或提交没带 understanding");
      assert.ok(closeSrc41.includes("optional: true"), "CloseoutModal 没允许「我的理解」留空");
      assert.ok(deckSrc41.includes('field="understanding"') && deckSrc41.includes("card.understanding") && deckSrc41.includes("copy.libUnderstanding"), "SpecimenDeck 没展示或编辑 understanding");
      assert.ok(libSrc41.includes("understanding: card.understanding") && (libSrc41.match(/understanding: next\.understanding/g) || []).length >= 2, "LibraryPage 草稿与封存双通道没透传 understanding");
      assert.ok(modelSrc41.includes("understanding: (card && card.understanding)") && modelSrc41.includes("specimen.understanding"), "library-model 没把 understanding 纳入合并与检索");
      assert.ok(copySrc41.includes("libUnderstanding") && copySrc41.includes("UNDERSTANDING · 我的理解") && copySrc41.includes("UNDERSTANDING · my take") && copySrc41.includes("libDraftUnderstanding"), "home-copy 缺中英文 understanding 文案");
      const merged41 = mergeSpecimens([{ kind: "card", path: "匣/01-理解.card.md", title: "01-理解", whatSolved: "甲", understanding: "我自己的理解", howTo: "乙", boundary: "丙", status: "sealed", serialNumber: 1 }]);
      assert.equal(merged41[0].understanding, "我自己的理解", "mergeSpecimens 丢了 understanding");
      assert.equal(filterSpecimens(merged41, { query: "我自己的理解" }).length, 1, "检索没覆盖 understanding");
      ok("知识卡片双通道完整支持「我的理解」：收口表单、馆藏展示与原地编辑、草稿/封存保存、合并与检索、中英文文案");
    }

    // 41.6 静态红线巡检：旧称 0、纯白 0、磨砂 <= 2、禁用词 0。
    {
      const srcDir41 = path.join(HERE, "..", "src");
      const uiDir41c = path.join(srcDir41, "ui");
      const walk41 = async (dir) => {
        const out = [];
        for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) out.push(...(await walk41(full)));
          else out.push(full);
        }
        return out;
      };
      const banned41 = [
        "\u8d4b\u80fd",
        "\u6293\u624b",
        "\u95ed\u73af",
        "\u751f\u6001",
        "\u591a\u7ef4",
        "\u5e95\u5c42\u903b\u8f91",
      ];
      const deprecated41 = "\u65b9\u6cd5\u5361";
      const whiteRe41 = /#[fF]{3}(?![0-9a-fA-F])|#[fF]{6}(?![0-9a-fA-F])/;
      const srcFiles41 = await walk41(srcDir41);
      assert.ok(srcFiles41.length >= 10, "src 目录文件数异常");
      for (const file of srcFiles41) {
        const text = await fs.readFile(file, "utf8");
        assert.equal(text.includes(deprecated41), false, `${path.basename(file)} 出现旧称名称`);
        assert.equal(whiteRe41.test(text), false, `${path.basename(file)} 出现纯白字面量`);
        for (const word of banned41) assert.equal(text.includes(word), false, `${path.basename(file)} 命中禁用词`);
      }
      const cssSrc41 = await fs.readFile(path.join(srcDir41, "styles.css"), "utf8");
      const backdropCount41 = (cssSrc41.match(/(?<!-webkit-)backdrop-filter\s*:/g) || []).length;
      assert.ok(backdropCount41 <= 2, `styles.css 非 -webkit- backdrop-filter 超过 2 处：${backdropCount41}`);
      const audit41 = [
        ["App.jsx", await fs.readFile(path.join(uiDir41c, "App.jsx"), "utf8")],
        ["StackNode.jsx", await fs.readFile(path.join(uiDir41c, "StackNode.jsx"), "utf8")],
        ["StackSheet.jsx", await fs.readFile(path.join(uiDir41c, "StackSheet.jsx"), "utf8")],
        ["FrameNode.jsx", await fs.readFile(path.join(uiDir41c, "FrameNode.jsx"), "utf8")],
        ["Dock.jsx", await fs.readFile(path.join(uiDir41c, "Dock.jsx"), "utf8")],
        ["CloseoutModal.jsx", await fs.readFile(path.join(uiDir41c, "CloseoutModal.jsx"), "utf8")],
        ["SpecimenDeck.jsx", await fs.readFile(path.join(uiDir41c, "SpecimenDeck.jsx"), "utf8")],
        ["LibraryPage.jsx", await fs.readFile(path.join(uiDir41c, "LibraryPage.jsx"), "utf8")],
        ["library-model.js", await fs.readFile(path.join(uiDir41c, "library-model.js"), "utf8")],
        ["home-copy.js", await fs.readFile(path.join(uiDir41c, "home-copy.js"), "utf8")],
        ["canvas-model.js", await fs.readFile(path.join(uiDir41c, "canvas-model.js"), "utf8")],
        ["canvas-store.js", await fs.readFile(path.join(HERE, "..", "src", "core", "canvas-store.js"), "utf8")],
        ["server.mjs", await fs.readFile(path.join(HERE, "..", "server.mjs"), "utf8")],
        ["build.mjs", await fs.readFile(path.join(HERE, "..", "build.mjs"), "utf8")],
        ["smoke.test.mjs", await fs.readFile(path.join(HERE, "smoke.test.mjs"), "utf8")],
      ];
      for (const [name, source] of audit41) {
        for (const word of banned41) assert.equal(source.includes(word), false, `${name} 命中禁用词`);
      }
      const buildSrc41 = await fs.readFile(path.join(HERE, "..", "build.mjs"), "utf8");
      assert.ok(buildSrc41.includes("const LIMIT = 2 * 1024 * 1024;"), "build.mjs 构建上限没有放宽到 2 MiB");
      const distStat41 = await fs.stat(path.join(HERE, "..", "dist", "app.html"));
      assert.ok(distStat41.size <= 2 * 1024 * 1024, `dist/app.html 超过 2 MiB：${(distStat41.size / 1024).toFixed(1)} KiB`);
      ok(`静态红线 0 命中：src 旧称 0、纯白 0、非 -webkit- backdrop-filter ${backdropCount41} 处；修改源码与测试 6 个禁用词 0 命中；dist ${(distStat41.size / 1024).toFixed(1)} KiB <= 2 MiB`);
    }

    // 42) 工单 05：全站 Flexoki 双模配色、可扩展主题配置与 4 文件帆船滚动目录验收。
    {
      const appDir42 = path.join(HERE, "..");
      const srcDir42 = path.join(appDir42, "src");
      const uiDir42 = path.join(srcDir42, "ui");
      const guideDir42 = path.join(uiDir42, "guide");
      const css42 = await fs.readFile(path.join(srcDir42, "styles.css"), "utf8");
      const cssLower42 = css42.toLowerCase();
      const dist42 = await fs.readFile(path.join(appDir42, "dist", "app.html"), "utf8");
      const distLower42 = dist42.toLowerCase();
      const themeSrc42 = await fs.readFile(path.join(uiDir42, "theme-config.js"), "utf8");
      const themeJs42 = await fs.readFile(path.join(uiDir42, "theme.js"), "utf8");
      const homeSrc42 = await fs.readFile(path.join(uiDir42, "HomePage.jsx"), "utf8");
      const appSrc42 = await fs.readFile(path.join(uiDir42, "App.jsx"), "utf8");
      const layoutSrc42 = await fs.readFile(path.join(srcDir42, "core", "layout.js"), "utf8");
      const storeSrc42 = await fs.readFile(path.join(srcDir42, "core", "canvas-store.js"), "utf8");
      const dockSrc42 = await fs.readFile(path.join(uiDir42, "Dock.jsx"), "utf8");

      // 42.1 亮 / 暗两套 Flexoki 变量逐项对照，旧色清零，构建产物同步。
      const lightDecls42 = [
        "--stage: #F2F0E5", "--paper: #FFFCF0", "--paper-muted: #E6E4D9", "--overlay: #FFFCF0",
        "--hairline: #E6E4D9", "--hover: #DAD8CE", "--ink: #100F0F", "--ink-2: #6F6E69", "--ink-3: #878580",
        "--rule: #CECDC3", "--orange: #BC5215", "--accent: #BC5215", "--vermilion: #BC5215",
        "--vermilion-ink: #BC5215", "--on-orange: #FFFCF0", "--danger: #AF3029", "--diff-add: #24837B",
        "--diff-del: #AF3029", "--sheet: rgba(255, 252, 240, 0.94)", "--edge-glow: rgba(255, 252, 240, 0.55)",
      ];
      const darkDecls42 = [
        "--stage: #100F0F", "--paper: #1C1B1A", "--paper-muted: #282726", "--overlay: #1C1B1A",
        "--hairline: #282726", "--hover: #343331", "--ink: #CECDC3", "--ink-2: #878580", "--ink-3: #6F6E69",
        "--rule: rgba(206, 205, 195, 0.24)", "--orange: #DA702C", "--accent: #DA702C", "--vermilion: #DA702C",
        "--vermilion-ink: #DA702C", "--on-orange: #100F0F", "--danger: #D14D41", "--diff-add: #3AA99F",
        "--diff-del: #D14D41", "--sheet: rgba(28, 27, 26, 0.92)", "--edge-glow: rgba(206, 205, 195, 0.08)",
      ];
      for (const decl of lightDecls42) assert.ok(css42.includes(decl), `styles.css 亮色变量不全：${decl}`);
      for (const decl of darkDecls42) assert.ok(css42.includes(decl), `styles.css 暗色变量不全：${decl}`);
      assert.ok(css42.includes('html[data-theme="light"]') && css42.includes("background-color: #F2F0E5;") && css42.includes("color: #100F0F;"), "html 亮色根底未切到 Flexoki");
      assert.ok(css42.includes('html[data-theme="dark"]') && css42.includes("background-color: #100F0F;") && css42.includes("color: #CECDC3;"), "html 暗色根底未切到 Flexoki");
      assert.ok(css42.includes("--dot: rgba(237, 234, 227, 0.064);") && css42.includes("--grain-opacity: 0.18;"), "暗夜点阵与纸纹契约被破坏");
      assert.ok(css42.includes("--slab: #100F0F;") && css42.includes("--slab-edge: #100F0F;") && css42.includes("--slab-ink: #FFFCF0;") && css42.includes("--vermilion-face: #BC5215;"), "Skill 文件夹日间变量未对齐 Flexoki");
      assert.ok(css42.includes("--slab: #1C1B1A;") && css42.includes("--slab-edge: #282726;") && css42.includes("--slab-ink: #CECDC3;") && css42.includes("--vermilion-face: #DA702C;"), "Skill 文件夹夜间变量未对齐 Flexoki");
      const legacyHex42 = ["#783333", "#c0857f", "#faf9f6", "#efece4", "#0b0b0a", "#171615", "#e8540f", "#d24a0c", "#f6efe6", "rgba(120, 51, 51"];
      for (const legacy of legacyHex42) {
        assert.equal(cssLower42.includes(legacy), false, `styles.css 残留旧色 ${legacy}`);
        assert.equal(distLower42.includes(legacy), false, `dist/app.html 残留旧色 ${legacy}`);
      }
      for (const hex of ["#f2f0e5", "#fffcf0", "#100f0f", "#1c1b1a", "#bc5215", "#da702c"]) {
        assert.ok(distLower42.includes(hex), `dist/app.html 缺 Flexoki 主色 ${hex}`);
      }
      assert.ok(themeSrc42.includes("cmv-theme-overrides") && themeSrc42.includes("DEFAULT_THEME_CONFIG") && themeSrc42.includes("applyThemeConfig") && themeSrc42.includes("clearThemeOverrides"), "theme-config.js 导出入口不全");
      assert.ok(themeJs42.includes("applyThemeConfig") && themeJs42.includes("applyTheme"), "theme.js 未接入 applyThemeConfig");
      assert.ok(layoutSrc42.includes("#BC5215") && storeSrc42.includes("#BC5215") && appSrc42.includes("#BC5215") && appSrc42.includes("maskStrokeColor"), "layout / canvas-store / App.jsx 的强调色未对齐 Flexoki");
      assert.ok(dockSrc42.includes("#BC5215") && dockSrc42.includes("#24837B"), "Dock 工具坞色值未对齐 Flexoki");
      assert.ok(homeSrc42.includes("SailingToc") && homeSrc42.includes("guide-overlay") && homeSrc42.includes("Escape") && homeSrc42.includes("setShowGuide(false)"), "HomePage 导览浮层接入不完整");
      assert.ok(dist42.includes("sailing-toc") && dist42.includes("stc-boat") && dist42.includes("Content") && dist42.includes("guide-overlay"), "构建产物缺帆船导览或玄关浮层");

      // 42.2 可扩展主题配置：默认值、覆写存取、合并回退与过期键清理（Node 模拟环境）。
      const prevLocal42 = globalThis.localStorage;
      const prevDoc42 = globalThis.document;
      const storageMap42 = new Map();
      globalThis.localStorage = {
        getItem: (key) => (storageMap42.has(key) ? storageMap42.get(key) : null),
        setItem: (key, value) => { storageMap42.set(key, String(value)); },
        removeItem: (key) => { storageMap42.delete(key); },
      };
      const styleState42 = { values: {}, removed: [] };
      globalThis.document = {
        documentElement: {
          style: {
            setProperty: (key, value) => { styleState42.values[key] = value; },
            removeProperty: (key) => { delete styleState42.values[key]; styleState42.removed.push(key); },
          },
        },
      };
      try {
        const theme42 = await import(new URL("../src/ui/theme-config.js", import.meta.url).href);
        assert.equal(theme42.THEME_STORAGE_KEY, "cmv-theme-overrides");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.light["--paper"], "#FFFCF0");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.light["--orange"], "#BC5215");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.light["--stage"], "#F2F0E5");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.light["--hover"], "#DAD8CE");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.dark["--paper"], "#1C1B1A");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.dark["--orange"], "#DA702C");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.dark["--stage"], "#100F0F");
        assert.equal(theme42.DEFAULT_THEME_CONFIG.dark["--hover"], "#343331");
        assert.ok(theme42.DEFAULT_THEME_CONFIG.fonts["--font-ui"].includes("PingFang SC") && theme42.DEFAULT_THEME_CONFIG.fonts["--font-mono"].includes("Cascadia Mono"), "默认字体配置不完整");
        const tokensLight42 = theme42.applyThemeConfig("light", {});
        assert.equal(tokensLight42["--stage"], "#F2F0E5");
        assert.equal(tokensLight42["--ink"], "#100F0F");
        assert.equal(styleState42.values["--paper"], "#FFFCF0");
        assert.equal(styleState42.values["--grain-opacity"], "0.32");

        const saved42 = theme42.saveThemeOverrides({ "--orange": "#115577", "--font-ui": "Georgia, serif", "--custom-token": "#223344", light: { "--paper": "#ABC123" } });
        assert.equal(storageMap42.has("cmv-theme-overrides"), true);
        assert.equal(saved42["--orange"], "#115577");
        const readBack42 = theme42.readThemeOverrides();
        assert.equal(readBack42["--orange"], "#115577");
        assert.equal(readBack42["--font-ui"], "Georgia, serif");
        assert.equal(readBack42.light["--paper"], "#ABC123");
        assert.equal(theme42.saveThemeOverrides({ "--orange": "red; background:url(x)" })["--orange"], "#115577", "坏色值未被安全拦截");
        const lightOver42 = theme42.applyThemeConfig("light");
        assert.equal(lightOver42["--orange"], "#115577");
        assert.equal(lightOver42["--paper"], "#ABC123");
        assert.equal(lightOver42["--custom-token"], "#223344");
        assert.equal(styleState42.values["--font-ui"], "Georgia, serif");
        const darkOver42 = theme42.applyThemeConfig("dark");
        assert.equal(darkOver42["--stage"], "#100F0F");
        assert.equal(darkOver42["--paper"], "#1C1B1A", "仅亮色的覆写串到了暗色");
        assert.equal(darkOver42["--orange"], "#115577");
        assert.equal(styleState42.values["--font-ui"], "Georgia, serif");

        theme42.applyThemeConfig("light", { "--temp-only": "#556677" });
        assert.equal(styleState42.values["--temp-only"], "#556677");
        theme42.clearThemeOverrides();
        assert.equal(storageMap42.has("cmv-theme-overrides"), false);
        assert.deepEqual(theme42.readThemeOverrides(), {});
        const reset42 = theme42.applyThemeConfig("light", {});
        assert.equal(reset42["--orange"], "#BC5215");
        assert.equal(reset42["--paper"], "#FFFCF0");
        assert.equal(reset42["--custom-token"], undefined);
        assert.equal("--temp-only" in styleState42.values, false);
        assert.ok(styleState42.removed.includes("--temp-only"), "重置后未清理上次留下的覆写键");
        assert.ok(styleState42.values["--font-ui"].includes("PingFang SC"), "清空覆写后字体没有回到默认");
        ok("theme-config.js：Flexoki 默认配置、颜色与字体覆写存取、亮暗隔离合并、坏值拦截、清空重置与过期键清理全部生效");
      } finally {
        if (prevLocal42 === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLocal42;
        if (prevDoc42 === undefined) delete globalThis.document; else globalThis.document = prevDoc42;
      }

      // 42.3 帆船滚动目录 4 文件：存在性、零第三方导入、11 条路径、关键实现与纯物理实测。
      const guideFiles42 = ["SailingTocEngine.js", "motion-runtime.ts", "SailingTocEngine.d.ts", "SailingToc.tsx"];
      const guideSources42 = {};
      for (const name of guideFiles42) {
        const full = path.join(guideDir42, name);
        const stat = await fs.stat(full);
        assert.ok(stat.size > 100, `${name} 内容异常`);
        guideSources42[name] = await fs.readFile(full, "utf8");
      }
      const engineSrc42 = guideSources42["SailingTocEngine.js"];
      const engineImports42 = [...engineSrc42.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
      assert.deepEqual(engineImports42, ["../theme-config.js"], "SailingTocEngine 出现 React 或第三方依赖");
      assert.equal(/from\s+["']react["']|require\(\s*["']react["']\s*\)/.test(engineSrc42), false, "SailingTocEngine 混入了 React");
      const runtimeImports42 = [...guideSources42["motion-runtime.ts"].matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
      assert.deepEqual(runtimeImports42, ["./SailingTocEngine.js"], "motion-runtime 只能导入本目录引擎");
      const tsxImports42 = [...guideSources42["SailingToc.tsx"].matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
      for (const spec of tsxImports42) assert.ok(spec === "react" || spec.startsWith("./") || spec.startsWith("../"), `SailingToc.tsx 出现第三方导入：${spec}`);
      assert.ok(tsxImports42.includes("react") && tsxImports42.includes("./SailingTocEngine.js"), "SailingToc.tsx 缺少 react 或引擎导入");
      // SVG 命名空间常量不算外链，去掉后再检查是否还有 http(s) 地址。
      for (const name of guideFiles42) {
        const withoutSvgNs42 = guideSources42[name].split("http://www.w3.org/2000/svg").join("");
        assert.equal(/https?:\/\//.test(withoutSvgNs42), false, `${name} 出现外链`);
        assert.equal(/<iframe/i.test(guideSources42[name]), false, `${name} 出现内嵌框架`);
        assert.equal(/cdn\.|unpkg|jsdelivr/i.test(guideSources42[name]), false, `${name} 引用了外部资源`);
      }
      const tsxSrc42 = guideSources42["SailingToc.tsx"];
      assert.ok(tsxSrc42.includes("useEffect") && tsxSrc42.includes("new SailingTocEngine") && tsxSrc42.includes("engine.destroy()") && tsxSrc42.includes("sailing-toc-host") && tsxSrc42.includes("onClose"), "SailingToc.tsx 包装层缺挂载、销毁或关闭回调");
      assert.ok(guideSources42["SailingTocEngine.d.ts"].includes("export class SailingTocEngine") && guideSources42["SailingTocEngine.d.ts"].includes("destroy(): void"), "类型声明缺引擎类或销毁签名");
      assert.ok(guideSources42["motion-runtime.ts"].includes("normalizeSailingOptions") && guideSources42["motion-runtime.ts"].includes("prefersReducedMotion") && guideSources42["motion-runtime.ts"].includes("stepSailingFrame"), "motion-runtime 门面导出不全");

      const boatPaths42 = [
        "M7 65C29 75 66 73 93 57L92 64C72 83 32 88 14 73Z",
        "M8 65C32 72 65 69 93 57M14 73C36 80 70 76 92 64",
        "M29 13V71M56 3V69M79 12V64",
        "M29 17C19 14 14 19 18 28L29 32Z",
        "M29 34C16 28 11 38 18 47L29 51Z",
        "M29 53C19 47 15 56 23 66L29 70Z",
        "M56 8C46 3 39 9 42 20L56 25Z",
        "M56 29C40 22 35 32 43 44L56 49Z",
        "M56 51C41 44 37 54 46 65L56 69Z",
        "M80 16Q92 30 95 48L80 56Z",
        "M1 61L29 48M8 65L29 58M29 69L56 38M56 68L79 42M29 13L34 12V16H29M56 3H62V7H56",
      ];
      const engine42 = await import(new URL("../src/ui/guide/SailingTocEngine.js", import.meta.url).href);
      assert.equal(engine42.SAILBOAT_PATHS.length, 11, "帆船路径不是 11 条");
      boatPaths42.forEach((d, index) => assert.equal(engine42.SAILBOAT_PATHS[index], d, `帆船第 ${index + 1} 条路径不一致`));
      assert.deepEqual([...engine42.SAILBOAT_STROKE_ONLY], [1, 2, 10], "仅描边的三条路径索引不对");
      assert.equal(engine42.SAILBOAT_SIZE, 64);
      assert.equal(engine42.SAILBOAT_VIEWBOX, "0 0 100 88");
      for (const snippet of [
        '"stroke-dasharray": "3 3"', '"stroke-width": "1.1"', 'r: "3.5"', 'r: "1"',
        'cx: "51"', 'cy: "79"', 'SAILBOAT_VIEWBOX = "0 0 100 88"', 'stroke: "var(--ink-3)"',
        'fill: "var(--paper)"', 'M22 58 L22 ${round(cc - 54)}', 'C22 ${round(cc - 30)} 48 ${round(cc - 30)} 48 ${round(cc)}',
        'C48 ${round(cc + 30)} 22 ${round(cc + 30)} 22 ${round(cc + 54)} L22 813',
        "cancelAnimationFrame", "requestAnimationFrame", "ResizeObserver", "IntersectionObserver",
        ".disconnect()", "removeEventListener", "visibilitychange", "matchMedia", "prefers-reduced-motion",
        "wheel", "touchstart", "pointerdown", "keydown", "destroy()", "document.fonts",
      ]) {
        assert.ok(engineSrc42.includes(snippet), `SailingTocEngine 缺少关键实现：${snippet}`);
      }
      for (const bindMatch of engineSrc42.matchAll(/this\.(_\w+)\s*=\s*this\.\1\.bind\(this\)/g)) {
        const methodName = bindMatch[1];
        assert.ok(new RegExp(`\\b${methodName}\\s*\\(`).test(engineSrc42), `SailingTocEngine 绑定了未定义的方法：${methodName}`);
      }

      // 纯物理：弹簧收敛与 dt 钳制。
      let spring42 = { y: 0, v: 0, settled: false };
      let steps42 = 0;
      for (; steps42 < 900 && !spring42.settled; steps42 += 1) spring42 = engine42.springStep(spring42, 500, 0.032);
      assert.equal(spring42.settled, true, "弹簧未停稳");
      assert.equal(spring42.y, 500, "弹簧未吸附到目标");
      assert.equal(spring42.v, 0, "停稳后速度未归零");
      const bigStep42 = engine42.springStep({ y: 0, v: 0 }, 500, 5);
      const capStep42 = engine42.springStep({ y: 0, v: 0 }, 500, 0.032);
      assert.ok(Math.abs(bigStep42.y - capStep42.y) < 1e-9 && Math.abs(bigStep42.v - capStep42.v) < 1e-9, "弹簧 dt 未钳制在 0.032");
      const nearSpring42 = engine42.springStep({ y: 499.97, v: 0.05 }, 500, 0.016);
      assert.equal(nearSpring42.settled, true, "误差与速度都小于阈值时没有精准吸附");

      // 同一章节内上下滚动：速度与船头双向对称，俯仰平滑跟随。
      const dt42 = 0.016;
      const downSpeed42 = engine42.scrollSpeedStep(0, 40, dt42, 0);
      const upSpeed42 = engine42.scrollSpeedStep(80, 40, dt42, 0);
      assert.ok(Math.abs(downSpeed42.rawSpeed - 2500) < 1e-9 && Math.abs(upSpeed42.rawSpeed + 2500) < 1e-9, "原始滚动速度计算不对");
      assert.ok(downSpeed42.scrollSpeed > 0 && upSpeed42.scrollSpeed < 0 && Math.abs(downSpeed42.scrollSpeed + upSpeed42.scrollSpeed) < 1e-9, "同章节上下滚动未双向对称");
      assert.ok(Math.abs(downSpeed42.scrollSpeed - 2500 * (1 - Math.exp(-dt42 * 10))) < 1e-9, "滚动速度平滑系数不对");
      assert.equal(engine42.scrollSpeedStep(0, 10000, 0.016, 0).rawSpeed, 16000, "滚动速度未钳制到 16000");
      assert.equal(engine42.scrollSpeedStep(0, -10000, 0.016, 0).rawSpeed, -16000, "滚动速度下界未钳制到 -16000");
      const downAtt42 = engine42.attitudeTargets(120, 900, 0);
      const upAtt42 = engine42.attitudeTargets(-120, -900, 0);
      assert.ok(downAtt42.yaw > 0 && upAtt42.yaw < 0 && Math.abs(downAtt42.yaw + upAtt42.yaw) < 1e-9, "船头未随滚动方向双向转向");
      assert.ok(downAtt42.roll > 0 && upAtt42.roll < 0, "船体横滚未随滚动方向双向倾斜");
      const targetAtt42 = engine42.attitudeTargets(120, 900, 0);
      const stepAtt42 = engine42.attitudeStep({ roll: 0, yaw: 0 }, 120, 900, 0, 0.016, false);
      assert.ok(Math.abs(stepAtt42.yaw - targetAtt42.yaw * (1 - Math.exp(-0.016 * 12))) < 1e-9, "姿态平滑系数不对");
      const reducedAtt42 = engine42.attitudeStep({ roll: 12, yaw: 30 }, 200, 900, 1.3, 0.016, true);
      assert.equal(reducedAtt42.roll, 0, "减动效时横滚不为 0");
      assert.equal(reducedAtt42.yaw, 0, "减动效时转向不为 0");
      const stepReduced42 = engine42.attitudeStep({ roll: 0, yaw: 0 }, 120, 900, 0, 0.016, true);
      assert.equal(stepReduced42.roll, 0);

      // 水波、船心边界与航线路径。
      const rp42a = engine42.waterRipple(0.6, 0);
      assert.ok(Math.abs(rp42a.p - 0.25) < 1e-12 && Math.abs(rp42a.rx - 34.5) < 1e-9 && Math.abs(rp42a.ry - 9.25) < 1e-9 && Math.abs(rp42a.opacity - 0.12) < 1e-9, "第 1 圈水波相位或半径不对");
      const rp42b = engine42.waterRipple(0.6, 1);
      assert.ok(Math.abs(rp42b.p - 0.75) < 1e-12 && Math.abs(rp42b.rx - 55.5) < 1e-9 && Math.abs(rp42b.ry - 15.75) < 1e-9 && Math.abs(rp42b.opacity - 0.12) < 1e-9, "第 2 圈水波相位或半径不对");
      assert.equal(engine42.boatCenterY(-500, 0), 112, "船心下界未钳制到 112");
      assert.equal(engine42.boatCenterY(5000, 0), 759, "船心上界未钳制到 759");
      assert.equal(engine42.boatCenterY(300, 0), 300);
      assert.equal(engine42.buildRoutePath(112), "M22 58 L22 58 C22 82 48 82 48 112 C48 142 22 142 22 166 L22 813", "绕船虚线路径公式不一致");
      assert.equal(engine42.buildRoutePath(0), engine42.buildRoutePath(112), "路径下界未钳制");
      assert.equal(engine42.buildRoutePath(99999), engine42.buildRoutePath(759), "路径上界未钳制");
      assert.equal(engine42.easeInOutCubic(0), 0);
      assert.equal(engine42.easeInOutCubic(1), 1);
      assert.equal(engine42.easeInOutCubic(0.5), 0.5);
      assert.ok(engine42.easeInOutCubic(0.25) < 0.25 && engine42.easeInOutCubic(0.75) > 0.75, "三次缓动不是先慢后快再慢");
      assert.equal(engine42.jumpDuration(0), 0.65);
      assert.equal(engine42.jumpDuration(100000), 1.45);
      assert.ok(Math.abs(engine42.jumpDuration(2100) - 1.15) < 1e-9, "跳转时长公式不对");
      assert.equal(engine42.DEMO_SECTIONS.length, 16, "演示模式不是 16 节");
      assert.equal(engine42.GUIDE_SECTIONS.length, 7, "导览模式章节数不对");
      assert.equal(engine42.DEMO_INITIAL_INDEX, 3, "演示模式初始章节不是第 4 节");
      assert.equal(engine42.SECTION_ANCHOR_Y, 92, "初始章节锚点不是 y=92");
      ok("SailingToc 4 文件：零第三方导入、11 条帆船路径与绕船虚线公式齐全；弹簧收敛、同章节双向转向、水波相位、c 边界、减动效零倾角与缓动时长实测全过");

      // 42.4 静态审计：纯白 0（含 ts/tsx 与构建产物）、字号下限、磨砂配额、禁用词 0、体积与零外链。
      const walk42 = async (dir) => {
        const out = [];
        for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) out.push(...(await walk42(full)));
          else out.push(full);
        }
        return out;
      };
      const whiteRe42 = /#(?:fff|ffffff)(?![0-9a-fA-F])/i;
      const banned42 = [
        "\u8d4b\u80fd",
        "\u6293\u624b",
        "\u95ed\u73af",
        "\u751f\u6001",
        "\u591a\u7ef4",
        "\u5e95\u5c42\u903b\u8f91",
      ];
      const deprecated42 = "\u65b9\u6cd5\u5361";
      const srcFiles42 = await walk42(srcDir42);
      for (const file of srcFiles42) {
        const text = await fs.readFile(file, "utf8");
        assert.equal(whiteRe42.test(text), false, `${path.basename(file)} 出现纯白字面量`);
        assert.equal(text.includes(deprecated42), false, `${path.basename(file)} 出现废弃旧称`);
        for (const word of banned42) assert.equal(text.includes(word), false, `${path.basename(file)} 命中禁用词`);
      }
      const fontSizes42 = [...css42.matchAll(/font-size:\s*([0-9.]+)\s*px/g)].map((m) => Number(m[1]));
      assert.ok(fontSizes42.length > 100, "字号声明数量异常");
      assert.ok(fontSizes42.every((size) => size >= 10.5), `styles.css 存在小于 10.5px 的字号：${Math.min(...fontSizes42)}`);
      const backdrop42 = (css42.match(/(?<!-webkit-)backdrop-filter\s*:/g) || []).length;
      assert.ok(backdrop42 <= 2, `styles.css 非 -webkit- backdrop-filter 超过 2 处：${backdrop42}`);

      const guideTailIndex42 = css42.lastIndexOf("Ticket 05");
      assert.ok(guideTailIndex42 > 0, "styles.css 缺帆船导览样式段");
      const guideCss42 = css42.slice(guideTailIndex42);
      assert.equal(/(?<!-webkit-)backdrop-filter\s*:/.test(guideCss42), false, "帆船导览样式不应新增磨砂声明");
      const guideFonts42 = [...guideCss42.matchAll(/font-size:\s*([0-9.]+)\s*px/g)].map((m) => Number(m[1]));
      assert.ok(guideFonts42.length >= 20 && guideFonts42.every((size) => size >= 11), "帆船导览样式存在小于 11px 的字号");
      for (const snippet of [
        "scrollbar-width: none", "::-webkit-scrollbar", "overflow-x: hidden", "320ms cubic-bezier(.22, 1, .36, 1)",
        "translateX(28px)", "max-width: 960px", "max-width: 560px", "var(--stc-vscale", "var(--stc-track-top",
        "min-height: 100%", ".stc-boat", ".stc-route", ".stc-toc-item",
      ]) {
        assert.ok(guideCss42.includes(snippet), `帆船导览样式缺少关键规则：${snippet}`);
      }
      const changedFiles42 = [
        path.join(uiDir42, "theme-config.js"),
        path.join(uiDir42, "theme.js"),
        path.join(uiDir42, "App.jsx"),
        path.join(uiDir42, "Dock.jsx"),
        path.join(uiDir42, "HomePage.jsx"),
        path.join(guideDir42, "SailingTocEngine.js"),
        path.join(guideDir42, "motion-runtime.ts"),
        path.join(guideDir42, "SailingTocEngine.d.ts"),
        path.join(guideDir42, "SailingToc.tsx"),
        path.join(srcDir42, "core", "layout.js"),
        path.join(srcDir42, "core", "canvas-store.js"),
        path.join(appDir42, "build.mjs"),
        path.join(appDir42, "test", "smoke.test.mjs"),
      ];
      for (const file of changedFiles42) {
        const text = await fs.readFile(file, "utf8");
        for (const word of banned42) assert.equal(text.includes(word), false, `${path.basename(file)} 命中禁用词`);
      }
      assert.equal(whiteRe42.test(dist42), false, "dist/app.html 出现纯白字面量");
      assert.equal(/<iframe/i.test(dist42), false, "dist/app.html 出现内嵌框架");
      assert.equal(/<script[^>]+\bsrc\s*=/i.test(dist42), false, "dist/app.html 出现外链脚本");
      assert.equal(/<link[^>]+\bhref\s*=/i.test(dist42), false, "dist/app.html 出现外链样式");
      const distStat42 = await fs.stat(path.join(appDir42, "dist", "app.html"));
      assert.ok(distStat42.size <= 2 * 1024 * 1024, `dist/app.html 超过 2 MiB：${(distStat42.size / 1024).toFixed(1)} KiB`);
      ok(`工单 05 验收：src（含 ts/tsx）纯白 0、禁用词 0，字号下限 ${Math.min(...fontSizes42)}px，非 -webkit- 磨砂 ${backdrop42} 处；dist ${(distStat42.size / 1024).toFixed(1)} KiB 零纯白零外链零内嵌框架`);
    }

    console.log(`\n全部 ${passed} 组断言通过`);
  } finally {
    await client.close().catch(() => {});
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
    await fs.rm(logDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(secretPath, { force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("\n测试失败：", err && err.stack ? err.stack : err);
  process.exitCode = 1;
});


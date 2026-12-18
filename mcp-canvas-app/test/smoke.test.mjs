/**
 * 端到端冒烟测试。
 * 全程在系统临时目录跑：真实拉起 server.mjs 子进程，走 stdio 协议。
 * 绝不读写 test-vault/01-实战测试画布.canvas。
 */

import assert from "node:assert/strict";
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
import { sanitizeBlueprintSvg } from "../src/core/blueprint.js";
import {
  ROLES,
  buildKnowledgeCardMarkdown,
  cardTitleOf,
  createEmptyMeta,
  findPlaceholderHit,
  nextMinorVersion,
  parseCardVersion,
  planStack,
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
    assert.ok(Buffer.byteLength(html, "utf8") < 1024 * 1024, "界面超过 1 MiB");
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
    for (const key of ["title", "whatSolved", "howTo", "boundary"]) {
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
    const conflictPath = path.join(root, "01-实战测试画布.conflict.canvas");
    const conflictStat = await fs.stat(conflictPath);
    assert.ok(conflictStat.size > 0, "没有生成冲突副本");
    ok("冲突时原文件毫发无损，同目录生成 .conflict.canvas");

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
    assert.deepEqual(snap.budget, { maxCards: 5, maxConclusions: 2, maxCharsPerCard: 120 });
    assert.equal(snap.permissionMode, "smart_guard");
    assert.equal(snap.pendingProposals, 0);
    assert.equal(typeof snap.mtimeMs, "number");
    assert.ok(Array.isArray(snap.alerts));
    ok(`canvas_state 返回锚点 1 / 前沿 ${snap.frontier.length} / 受阻 ${snap.blockedCount} / 预算 5·2·120`);

    console.log("12) 硬预算与 mtime 冲突整批拦截");
    const beforeBudget = await countLogLines(orchLogAbs);
    const tooMany = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [1, 2, 3, 4, 5, 6].map((i) => ({ op: "addCard", role: "fact", text: `事实 ${i}：一张一张读得完` })),
      },
    });
    assert.equal(tooMany.isError, true, "单轮 6 张卡没有被拦下");
    assert.ok(String(tooMany.content[0].text).includes("5 张"), "超卡提示没写清上限");

    const tooLong = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [{ op: "addCard", role: "fact", text: `超长卡：${"长".repeat(117)}` }],
      },
    });
    assert.equal(tooLong.isError, true, "121 字没有被拦下");
    assert.ok(String(tooLong.content[0].text).includes("120 字"), "超字提示没写清上限");

    const tooManyConclusions = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
        ops: [1, 2, 3].map((i) => ({ op: "addCard", role: "spine", text: `结论 ${i}：一句话判断` })),
      },
    });
    assert.equal(tooManyConclusions.isError, true, "3 张结论卡没有被拦下");
    assert.ok(String(tooManyConclusions.content[0].text).includes("2 张"), "超结论提示没写清上限");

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
    ok("6 张超卡 / 121 字超字 / 3 张超结论 / 过期 mtime 四路整批拒绝，磁盘纹丝不动");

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
        ops: [1, 2, 3, 4, 5, 6].map((i) => ({ op: "addCard", role: "fact", text: `冒充人类第 ${i} 张` })),
      },
    });
    assert.equal(spoofHumanSix.isError, true, "外通道自报人类绕过了预算");
    assert.ok(String(spoofHumanSix.content[0].text).includes("5 张"), "预算拦截提示不清楚");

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
    ok("缺凭证 / 错凭证的保存、导入、建匣、收口全部拒写；外通道自报人类被按机器人拦在 5 张上限；带凭证保存照常落盘并如实记账");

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
    assert.equal(tplSmartBackdoor.isError, true, "智能保护下机器人经 append 铺出 7 张母版卡");
    assert.ok(String(tplSmartBackdoor.content[0].text).includes("5 张"), "预算拦截提示没写清上限");
    assert.equal((await readJson(holeAbs)).nodes.length, holeNodesAfterHuman, "智能保护下磁盘仍多了母版卡");
    ok("逐步拦截下新增节点、新增连线、追加母版三路全拒且磁盘不变；人类带凭证照常铺开；智能保护下机器人被 5 张硬预算拦下");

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
    assert.ok(issueMediaSrc.includes('type="application/pdf"'), "PDF 纸面窗没有用原生 object");
    assert.equal(issueMediaSrc.includes("<iframe"), false, "MediaNode 混进了内嵌框架");
    assert.ok(issueMediaSrc.includes("openVaultFile"), "PDF 卡没有系统打开");
    assert.ok(issueBridgeSrc.includes("app_open_vault_file"), "bridge 没接 app_open_vault_file");
    assert.ok(issueServerSrc.includes("PDF_LIMIT") && issueServerSrc.includes('".pdf": "application/pdf"'), "服务端没有 PDF 白名单");
    assert.ok(issueServerSrc.includes('".sql"') && issueServerSrc.includes('".log"'), "服务端文本 / 代码白名单不齐");
    assert.ok(issueHomeSrc.includes("onCreateCanvas"), "第 1 页没有新建画布入口");
    assert.ok(issueLibSrc.includes("onCreateCanvas"), "第 2 页没有新建画布入口");

    const issueDist = await client.readResource({ uri: APP_URI });
    const issueHtml = issueDist.contents[0].text;
    assert.ok(Buffer.byteLength(issueHtml, "utf8") < 1024 * 1024, "dist/app.html 超过 1 MiB");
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
    assert.equal((issueCardSrc.match(/className="tool-btn/g) || []).length <= 6, true, "CardNode 浮条按钮超过 6 枚");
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
    const scrimRules = issueCssSrc.match(/\.sheet-scrim\s*\{[^}]*background:\s*rgba\(([^)]+)\)/);
    assert.ok(scrimRules, "纸面背幕没有用半透色");
    const scrimAlpha = Number(String(scrimRules[1]).split(",").pop().trim());
    assert.ok(scrimAlpha > 0.3 && scrimAlpha < 0.6, "纸面背幕不是柔淡半透");
    const backdropCount = (issueCssSrc.match(/(?<!-webkit-)backdrop-filter:/g) || []).length;
    assert.ok(backdropCount <= 2, `同屏磨砂超过 2 处：${backdropCount}`);
    assert.equal(/fitView|setViewport/.test(issueSheetSrc), false, "SheetModal 里出现了 fitView 或 setViewport");
    assert.equal(/fitView|setViewport/.test(issueStackSheetSrc), false, "StackSheet 里出现了 fitView 或 setViewport");
    const issueHtmlFinal = (await client.readResource({ uri: APP_URI })).contents[0].text;
    assert.ok(Buffer.byteLength(issueHtmlFinal, "utf8") < 1024 * 1024, "dist/app.html 超过 1 MiB");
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
    ok("SheetModal 零内嵌框架、PDF 走 Blob URL 且释放、背幕柔淡半透、无 fitView / setViewport；dist < 1 MiB、零纯白、零外链，十一个新改文件禁用词 0 命中");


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
    assert.ok(Buffer.byteLength(issueHtml36, "utf8") < 1024 * 1024, "dist/app.html 超过 1 MiB");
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
    assert.ok(Buffer.byteLength(issueHtml37, "utf8") < 1024 * 1024, "dist/app.html 超过 1 MiB");
    assert.equal(/<iframe/i.test(issueHtml37), false, "dist/app.html 出现内嵌框架");
    assert.equal(issueHtml37.includes("#FFFFFF"), false, "dist/app.html 出现 #FFFFFF");
    assert.equal(/<script[^>]+src=/i.test(issueHtml37), false, "dist/app.html 出现外链脚本");
    assert.equal(/<link[^>]+href=/i.test(issueHtml37), false, "dist/app.html 出现外链样式");
    ok("renderer.js 已物理删除，光学过渡与减动效样式就绪，夜间点阵 0.064 / 纸纹 0.18，全仓零纯白、零极小字号、零禁用词、dist < 1 MiB");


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


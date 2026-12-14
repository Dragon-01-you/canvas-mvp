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
import { computeAncestorSpotlight } from "../src/ui/canvas-model.js";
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
  });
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
    ok("资源 MIME 正确、HTML 零外链、体积小于 1 MiB");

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
      "app_list_workspace_overview", "app_create_folder_topic",
    ]) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, `缺少 ${name}`);
      assert.deepEqual(tool._meta.ui.visibility, ["app"], `${name} 未标记为仅应用可见`);
    }
    const cardTool = tools.find((t) => t.name === "app_save_knowledge_card");
    for (const key of ["title", "whatSolved", "howTo", "boundary"]) {
      assert.ok(cardTool.inputSchema.properties[key], `知识卡工具缺少入参 ${key}`);
    }
    ok("open_canvas 挂上 aux_pane；app_* 十个工具均为应用专用（含玄关总览与建匣）");

    console.log("3) 打开默认画布与铺开六分区母版");
    const opened = await client.callTool({ name: "open_canvas", arguments: {} });
    assert.equal(opened.isError, undefined);
    assert.equal(opened.structuredContent.canvasPath, "01-实战测试画布.canvas");
    assert.ok(opened.structuredContent.nodeCount >= 2);
    assert.ok(opened.structuredContent.initialData.canvas.nodes.length >= 2);
    const tpl = await client.callTool({ name: "apply_six_zone_template", arguments: {} });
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
    const report = await client.callTool({
      name: "get_detective_report",
      arguments: { canvasPath: "detective.canvas" },
    });
    assert.equal(report.isError, undefined);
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
      arguments: { filename: "封面.png", mimeType: "image/png", base64: pngBase64 },
    });
    assert.equal(imgImport.isError, undefined, `图片导入失败：${JSON.stringify(imgImport)}`);
    assert.equal(imgImport.structuredContent.kind, "image");
    assert.equal(imgImport.structuredContent.filePath, "assets/封面.png");
    assert.equal(imgImport.structuredContent.bytes, png.length);
    assert.ok((await fs.stat(path.join(root, "assets", "封面.png"))).size > 0, "图片没有落到 assets/");

    const mdImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "思路.md", mimeType: "text/markdown", base64: Buffer.from("# 思路\n\n- 先写结论\n", "utf8").toString("base64") },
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
      arguments: { filename: "演示.mp4", mimeType: "video/mp4", base64: mp4.toString("base64") },
    });
    assert.equal(videoImport.isError, undefined, `短视频导入失败：${JSON.stringify(videoImport)}`);
    assert.equal(videoImport.structuredContent.kind, "video");
    assert.equal(videoImport.structuredContent.filePath, "assets/演示.mp4");
    ok("图片 / Markdown / 短视频都写进沙盒 assets/ 并返回相对路径");

    const evilImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "../../evil.png", mimeType: "image/png", base64: pngBase64 },
    });
    assert.equal(evilImport.isError, undefined);
    assert.equal(evilImport.structuredContent.filePath, "assets/evil.png", "穿越文件名没有被清洗");
    const outsideEvil = path.join(path.dirname(root), "evil.png");
    assert.equal(await fs.stat(outsideEvil).then(() => true).catch(() => false), false, "文件被写到工作区外");
    const dupeImport = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "封面.png", mimeType: "image/png", base64: pngBase64 },
    });
    assert.notEqual(dupeImport.structuredContent.filePath, "assets/封面.png", "重名没有自动加时间戳后缀");
    assert.ok(dupeImport.structuredContent.filePath.startsWith("assets/封面-"), "重名后缀格式不对");
    ok("../../ 穿越被清洗到 assets/ 内，重名自动加时间戳后缀");

    const oversized = Buffer.alloc(1024 * 1024 + 64, 0x61).toString("base64");
    const tooBig = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "太长.txt", mimeType: "text/plain", base64: oversized },
    });
    assert.equal(tooBig.isError, true, "超过 1 MiB 的文本没有被拦下");
    assert.ok(String(tooBig.content[0].text).includes("1 MiB"), "超限提示没有写清上限");
    const badType = await client.callTool({
      name: "app_import_asset",
      arguments: { filename: "程序.exe", base64: pngBase64 },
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
        ops: [1, 2, 3, 4, 5, 6].map((i) => ({ op: "addCard", role: "fact", text: `人手一张 ${i}` })),
      },
    });
    assert.equal(humanSix.isError, undefined, "人类操作被预算误拦");
    assert.equal(humanSix.structuredContent.diff.addedNodes.length, 6, "人类批次没有全部落盘");
    ok("actor=human 时配额让路，6 张卡照常落盘（闸门认人不认死数）");

    console.log("13) 锁卡物理拒写");
    const locked = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: orchRel, ops: [{ op: "lock", nodeId: "s-1" }] },
    });
    assert.equal(locked.isError, undefined, `加锁失败：${JSON.stringify(locked)}`);
    assert.equal((await readJson(orchMetaAbs)).nodesMeta["s-1"].locked, true, "锁没有落进元数据");

    const lockTextBefore = (await readJson(orchAbs)).nodes.find((n) => n.id === "s-1").text;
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
    ok("locked: true 的卡：批处理改写、旧接口删除、旧接口改写三路全部物理拒绝");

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
    const accepted = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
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

    console.log("16) decideFrontier 拍板后自动解锁下游");
    const decided = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: orchRel,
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

    await client.callTool({
      name: "patch_canvas_nodes",
      arguments: {
        canvasPath: pilePath,
        nodesMetaPatch: { "f-2": { frontierStatus: "locked" }, "f-3": { frontierStatus: "locked" } },
      },
    });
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
        ops: [{ op: "addCard", id: "p-1", role: "fact", text: "权限压测用的第一张卡" }],
      },
    });

    const selfOpen = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: permPath, ops: [{ op: "setPermission", mode: "open" }] },
    });
    assert.equal(selfOpen.isError, true, "机器人把自己权限放开了");
    assert.ok(String(selfOpen.content[0].text).includes("open"), "自放开拦截提示不清楚");

    const toStep = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: permPath, actor: "human", ops: [{ op: "setPermission", mode: "step_intercept" }] },
    });
    assert.equal(toStep.structuredContent.permissionMode, "step_intercept", "权限档没切过去");

    const stepped = await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: permPath, ops: [{ op: "addCard", role: "fact", text: "逐步拦截下这张不该落" }] },
    });
    assert.equal(stepped.isError, undefined, "逐步拦截不该整批报错，应只拦下那一条");
    assert.equal(stepped.structuredContent.diff.addedNodes.length, 0, "逐步拦截没拦住新增");
    assert.equal(stepped.structuredContent.diff.skipped.length, 1, "逐步拦截没记账");

    const allowedStep = await client.callTool({
      name: "apply_layout_ops",
      arguments: {
        canvasPath: permPath,
        ops: [{ op: "addCard", role: "fact", text: "人已明确放行的卡", allow: true }],
      },
    });
    assert.equal(allowedStep.structuredContent.diff.addedNodes.length, 1, "allow: true 没能放行");

    await client.callTool({
      name: "apply_layout_ops",
      arguments: { canvasPath: permPath, actor: "human", ops: [{ op: "setPermission", mode: "smart_guard" }] },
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
    ok("机器人不能自放开权限；step_intercept 只拦不炸并留账；allow 放行；dryRun 只算不写");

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
    assert.ok(cardLog.includes("本人手写收口"), "成长日志没有收口记录");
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
    assert.ok(String(topicBox.latestCardTitle || "").length > 0, "最近一张卡名是空的");
    assert.ok(
      topicBox.items.some((item) => item.kind === "canvas" && item.path === `${topicId}/盒模型.canvas`),
      "条目里没有那张画布",
    );
    assert.ok(
      topicBox.items.some((item) => item.kind === "card" && item.path === `${topicId}/盒模型.card.md`),
      "条目里没有那张知识卡",
    );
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
      arguments: { name: "树形分支" },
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
      arguments: { name: "../越界匣" },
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
      arguments: { name: "   " },
    });
    assert.equal(emptyTopic.isError, true, "空名字竟然过了");

    const dupeTopic = await client.callTool({
      name: "app_create_folder_topic",
      arguments: { name: "树形分支" },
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

    const pairedCanvasItem = specimenBox.items.find((item) => (
      item.kind === "canvas" && item.path === `${specimenId}/${sealedStem}.canvas`
    ));
    assert.equal(
      pairedCanvasItem.archivedCardPath,
      `${specimenId}/${sealedStem}.card.md`,
      "同目录画布没认出自己已经被封存",
    );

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

    console.log(`\n全部 ${passed} 组断言通过`);  } finally {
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

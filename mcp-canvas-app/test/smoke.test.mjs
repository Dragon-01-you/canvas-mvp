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
      "app_import_asset", "app_list_canvases", "app_open_vault_folder",
    ]) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, `缺少 ${name}`);
      assert.deepEqual(tool._meta.ui.visibility, ["app"], `${name} 未标记为仅应用可见`);
    }
    ok("open_canvas 挂上 aux_pane；app_* 七个工具均为应用专用");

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
    assert.equal(diskMeta.version, 1);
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

    assert.ok((await fs.stat(assetDir)).isDirectory(), "assets 目录没有建出来");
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

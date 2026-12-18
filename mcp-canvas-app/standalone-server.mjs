#!/usr/bin/env node
/**
 * 可编辑的独立画布宿主（standalone host）。
 *
 * 作用：把 server.mjs 拉起来，通过 stdio 调 MCP 工具；再用一个本地网页把
 * dist/app.html 放进 iframe，并在父页面里补上最小宿主桥，让界面能加载画布、
 * 编辑并保存。画布壳源码不改，写入仍由 server.mjs 唯一负责。
 *
 * 用法：node standalone-server.mjs --root ../test-vault --port 5181
 */

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "server.mjs");
const APP_URI = "ui://canvas-mvp/app.html";
const DEFAULT_CANVAS = "03-从0到1创建一个应用.canvas";
const BODY_LIMIT = 24 * 1024 * 1024;
/** 界面启动时会不带路径地调 app_load_canvas；独立宿主统一补成当前画布。 */
const CANVAS_SCOPED_TOOLS = new Set([
  "open_canvas",
  "app_load_canvas",
  "app_save_canvas",
  "app_reload_latest_canvas",
  "apply_layout_ops",
  "canvas_state",
  "patch_canvas_nodes",
  "patch_canvas_edges",
]);

function parseArgs(argv) {
  const out = { root: "../test-vault", port: 5181, canvas: DEFAULT_CANVAS };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && argv[i + 1]) out.root = argv[(i += 1)];
    else if (arg.startsWith("--root=")) out.root = arg.slice(7);
    else if (arg === "--port" && argv[i + 1]) out.port = Number(argv[(i += 1)]);
    else if (arg.startsWith("--port=")) out.port = Number(arg.slice(7));
    else if (arg === "--canvas" && argv[i + 1]) out.canvas = argv[(i += 1)];
    else if (arg.startsWith("--canvas=")) out.canvas = arg.slice(9);
  }
  if (!Number.isInteger(out.port) || out.port <= 0 || out.port > 65535) {
    throw new Error(`端口不合法：${out.port}`);
  }
  return out;
}

const args = parseArgs(process.argv);
const ROOT = path.resolve(HERE, args.root);
const CANVAS = args.canvas;

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [SERVER, "--root", ROOT],
  stderr: "pipe",
  env: { ...process.env, XH_NO_SPAWN: "1" },
});
if (transport.stderr) {
  transport.stderr.setEncoding("utf8");
  transport.stderr.on("data", (chunk) => process.stderr.write(chunk));
}

const client = new Client({ name: "canvas-standalone-host", version: "0.1.0" });
await client.connect(transport);

async function readAppHtml() {
  const resource = await client.readResource({ uri: APP_URI });
  const first = resource && Array.isArray(resource.contents) ? resource.contents[0] : null;
  const text = first && typeof first.text === "string" ? first.text : "";
  if (!text) throw new Error("读不到画布界面资源：ui://canvas-mvp/app.html");
  return text;
}

const APP_HTML = await readAppHtml();
const OPEN_RESULT = await client.callTool({
  name: "open_canvas",
  arguments: { canvasPath: CANVAS },
});
if (OPEN_RESULT.isError) {
  const detail = OPEN_RESULT.content?.map((item) => item.text).filter(Boolean).join("\n") || "打开画布失败";
  throw new Error(detail);
}

const HOST_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>可编辑画布 · ${CANVAS}</title>
  <style>
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #F6F4F1; }
    #frame { display: block; width: 100vw; height: 100vh; border: 0; }
    #boot { position: fixed; inset: 0; display: grid; place-items: center; font: 13px/1.6 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; color: #5E5852; background: #F6F4F1; }
  </style>
</head>
<body>
  <div id="boot">正在连接本地画布服务…</div>
  <iframe id="frame" title="可编辑画布" allow="clipboard-read; clipboard-write"></iframe>
  <script>
    (function () {
      var frame = document.getElementById("frame");
      var boot = document.getElementById("boot");
      var initialized = false;

      function post(message) {
        if (frame.contentWindow) frame.contentWindow.postMessage(message, "*");
      }

      window.addEventListener("message", function (event) {
        if (event.source !== frame.contentWindow) return;
        var message = event.data;
        if (!message || message.jsonrpc !== "2.0") return;

        if (message.method === "ui/initialize") {
          post({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: (message.params && message.params.protocolVersion) || "2026-01-26",
              hostInfo: { name: "Standalone Host", version: "0.1.0" },
              hostCapabilities: {
                openLinks: {},
                downloadFile: {},
                serverTools: {},
                serverResources: {},
                logging: {}
              },
              hostContext: {
                theme: "light",
                platform: "web",
                displayMode: "inline",
                locale: "zh-CN",
                timeZone: "Asia/Shanghai"
              }
            }
          });
          return;
        }

        if (message.method === "ui/notifications/initialized") {
          if (initialized) return;
          initialized = true;
          boot.remove();
          fetch("/api/initial", { cache: "no-store" })
            .then(function (res) { return res.json(); })
            .then(function (payload) {
              post({
                jsonrpc: "2.0",
                method: "ui/notifications/tool-input",
                params: { arguments: payload.arguments || {} }
              });
              post({
                jsonrpc: "2.0",
                method: "ui/notifications/tool-result",
                params: payload.result || {}
              });
            })
            .catch(function (err) {
              post({
                jsonrpc: "2.0",
                method: "ui/notifications/tool-result",
                params: { isError: true, content: [{ type: "text", text: "加载画布失败：" + String(err) }] }
              });
            });
          return;
        }

        if (message.method === "tools/call") {
          fetch("/api/tool", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name: message.params && message.params.name,
              arguments: (message.params && message.params.arguments) || {}
            })
          })
            .then(function (res) { return res.json(); })
            .then(function (result) {
              post({ jsonrpc: "2.0", id: message.id, result: result });
            })
            .catch(function (err) {
              post({
                jsonrpc: "2.0",
                id: message.id,
                result: { isError: true, content: [{ type: "text", text: String(err) }] }
              });
            });
          return;
        }

        if (message.id === undefined) return;

        if (message.method === "ping") {
          post({ jsonrpc: "2.0", id: message.id, result: {} });
          return;
        }
        if (message.method === "ui/open-link") {
          var url = message.params && message.params.url;
          if (url) window.open(url, "_blank", "noopener");
          post({ jsonrpc: "2.0", id: message.id, result: { isError: false } });
          return;
        }
        if (message.method === "ui/download-file") {
          // 让界面退回浏览器原生下载，不额外实现宿主下载通道。
          post({ jsonrpc: "2.0", id: message.id, result: { isError: true } });
          return;
        }
        if (message.method === "ui/request-display-mode") {
          post({ jsonrpc: "2.0", id: message.id, result: { mode: "inline" } });
          return;
        }
        if (message.method === "ui/message") {
          post({ jsonrpc: "2.0", id: message.id, result: { isError: false } });
          return;
        }
        if (message.method === "ui/update-model-context") {
          post({ jsonrpc: "2.0", id: message.id, result: {} });
          return;
        }
        post({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: "独立宿主暂未实现：" + message.method }
        });
      });

      frame.src = "/app.html";
    })();
  </script>
</body>
</html>`;

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendHtml(res, html) {
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(html),
  });
  res.end(html);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new Error("请求体超过 24 MiB 上限"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (err) {
        reject(new Error(`请求体不是合法 JSON：${err.message}`));
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (req.method === "GET" && url.pathname === "/") {
    sendHtml(res, HOST_HTML);
    return;
  }
  if (req.method === "GET" && url.pathname === "/app.html") {
    sendHtml(res, APP_HTML);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      canvasPath: CANVAS,
      nodeCount: OPEN_RESULT.structuredContent?.summary?.nodeCount ?? null,
      edgeCount: OPEN_RESULT.structuredContent?.summary?.edgeCount ?? null,
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/initial") {
    sendJson(res, 200, { arguments: { canvasPath: CANVAS }, result: OPEN_RESULT });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/tool") {
    try {
      const payload = await readJsonBody(req);
      const name = String(payload.name || "");
      if (!name) throw new Error("缺少工具名");
      const toolArgs = payload.arguments && typeof payload.arguments === "object" ? { ...payload.arguments } : {};
      if (CANVAS_SCOPED_TOOLS.has(name) && !toolArgs.canvasPath) toolArgs.canvasPath = CANVAS;
      const result = await client.callTool({ name, arguments: toolArgs });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 200, {
        isError: true,
        content: [{ type: "text", text: err && err.message ? err.message : String(err) }],
      });
    }
    return;
  }
  sendJson(res, 404, { isError: true, content: [{ type: "text", text: "没有这个路径" }] });
});

let closing = false;
async function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  server.close();
  try {
    await client.close();
  } catch {
    /* 关闭失败不阻塞退出 */
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

server.listen(args.port, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${args.port}/`;
  console.log(`[standalone] 可编辑画布：${url}`);
  console.log(`[standalone] 画布：${CANVAS}`);
  console.log(`[standalone] PID：${process.pid}`);
  console.log(`[standalone] 停止：kill ${process.pid}`);
});

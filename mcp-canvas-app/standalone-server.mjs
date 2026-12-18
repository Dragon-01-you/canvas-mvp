#!/usr/bin/env node
/**
 * standalone-server.mjs —— 浏览器独立模式的最小本地 HTTP 桥。
 *
 * 只做三件事：
 *   1. 把 dist/app.html（经 server.mjs 资源通道注入宿主凭证）托管在 / 上；
 *   2. POST /api/tool 把界面发来的工具调用原样转给 server.mjs 子进程，业务逻辑一行不复制；
 *   3. POST /api/ai 按 {nodeId, nodeTitle, question} 取回一段回答（默认本地 mock，可用环境变量接真实端点）。
 *
 * 唯一写入者仍是 server.mjs：这里只是 stdio ⇄ HTTP 的转接，不自己碰 .canvas。
 * 既能直接 `node standalone-server.mjs --root <工作区>` 当命令行启动，
 * 也能被 import 后调用 startStandaloneServer({ root, port: 0 }) 拉起临时端口做自检。
 */

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF_PATH = fileURLToPath(import.meta.url);
const APP_URI = "ui://canvas-mvp/app.html";
const DEFAULT_PORT = 5180;
const DEFAULT_ROOT = path.join(HERE, "..", "test-vault");
const DEFAULT_HOST = "127.0.0.1";
const BODY_LIMIT = 32 * 1024 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

function parsePort(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : null;
}

function parseArgs(argv, from = 2) {
  const out = { root: "", port: null, host: "", log: "" };
  for (let i = from; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root" && argv[i + 1]) out.root = argv[(i += 1)];
    else if (arg.startsWith("--root=")) out.root = arg.slice(7);
    else if (arg === "--port" && argv[i + 1]) out.port = parsePort(argv[(i += 1)]);
    else if (arg.startsWith("--port=")) out.port = parsePort(arg.slice(7));
    else if (arg === "--host" && argv[i + 1]) out.host = argv[(i += 1)];
    else if (arg.startsWith("--host=")) out.host = arg.slice(7);
    else if (arg === "--log" && argv[i + 1]) out.log = argv[(i += 1)];
    else if (arg.startsWith("--log=")) out.log = arg.slice(6);
  }
  return out;
}

function excerptOf(text, limit = 46) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > limit ? `${chars.slice(0, limit).join("")}…` : flat;
}

/** 本地 mock：用节点真实正文与问题拼出一段可读的教学式回答，明确标注来源。 */
function mockAnswer({ nodeTitle, question, nodeText }) {
  const title = nodeTitle || "这张卡";
  const raw = String(nodeText || "").replace(/\s+/g, " ").trim();
  const size = Array.from(raw).length;
  const quote = raw ? `「${excerptOf(raw)}」` : "（目前正文还是空的）";
  const lines = [`这张卡现在的内容是 ${quote}，共 ${size} 字。`, ""];

  if (/验证|怎么知道|证据|跑通|测/.test(question)) {
    lines.push(
      "- 先把「算通过」写成一条可观测的结果：一个数字、一张截图或一次真实运行的输出，再讨论别的。",
      `- 就「${title}」而言，最小验证是用一次真实运行走完，把实际结果与预期差在哪写回卡片。`,
      "- 如果这一步现在无法验证，把阻碍写在卡片末尾，它本身就是下一步要解决的问题。",
    );
  } else if (/为什么|原因|导致|怎么会/.test(question)) {
    lines.push(
      "- 把因果拆成两段：先确认现象确实存在，再找唯一能解释它的条件，不要一次列五条猜想。",
      `- 以「${title}」为例，先写清「不满足哪个条件时现象消失」，这是检验因果最快的办法。`,
      `- 现有正文只有 ${size} 字，建议补一条真实发生过的例子，避免解释停在推测层面。`,
    );
  } else if (/下一步|怎么办|怎么做|如何/.test(question)) {
    lines.push(
      `- 一步只做一件事：给「${title}」补上「做到什么程度算解决」这一行。`,
      "- 第二步拿一次真实使用去撞它，记录卡在哪，而不是继续在卡里补充设想。",
      "- 第三步把结果写回这张卡；如果结论变了，就直接改正文，不要另开一张重复卡。",
    );
  } else {
    lines.push(
      "- 先分清这张卡是结论还是过程：结论要能一句话说清，过程要能指出下一步动作。",
      `- 围绕「${title}」，缺的往往是「判据」：什么情况算成立，什么情况算不成立。`,
      "- 需要的话，可以把这个问题拆成两张卡：一张写已知事实，一张写还没验证的假设。",
    );
  }
  lines.push("", "（本轮由本地 mock 生成，未调用真实模型。）");
  return lines.join("\n");
}

function json(res, status, payload) {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  res.end(text);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("请求体过大"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("请求体不是合法 JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function isLoopback(req) {
  const addr = String((req.socket && req.socket.remoteAddress) || "");
  return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
}

/**
 * 启动独立模式本地服务。
 * 返回 { url, port, host, vaultRoot, toolCount, close }。
 * options: { root, port, host, logPath, args, quiet, env }
 */
export async function startStandaloneServer(options = {}) {
  const cli = Array.isArray(options.args) ? parseArgs(options.args) : { root: "", port: null, host: "", log: "" };
  const env = options.env || process.env;
  const vaultRoot = path.resolve(
    options.root || cli.root || env.XH_VAULT_ROOT || DEFAULT_ROOT,
  );
  const envPort = parsePort(env.XH_SPIKE_PORT);
  const port = options.port != null
    ? options.port
    : (cli.port != null ? cli.port : (envPort != null ? envPort : DEFAULT_PORT));
  const host = options.host || cli.host || env.XH_SPIKE_HOST || DEFAULT_HOST;
  const logPath = options.logPath || cli.log || env.XH_STANDALONE_LOG || "";
  const quiet = Boolean(options.quiet);

  // —— 子进程：server.mjs 才是唯一写入者 ——
  const client = new Client({ name: "canvas-standalone-bridge", version: "0.2.0" }, { capabilities: {} });
  const serverArgs = [path.join(HERE, "server.mjs"), "--root", vaultRoot];
  if (logPath) serverArgs.push("--log", path.resolve(logPath));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: serverArgs,
    cwd: HERE,
    stderr: options.stderr || "inherit",
    // 画布整张保存与素材导入可能超过默认 10 MB 读缓冲，这里放到与请求体上限一致。
    maxBufferSize: BODY_LIMIT,
  });

  await client.connect(transport);
  const toolList = (await client.listTools()).tools || [];
  const appHtml = (await client.readResource({ uri: APP_URI })).contents[0].text;

  // 宿主凭证由 server.mjs 注入在 HTML 里：这里读出来，独立模式的直接接口调用也能带上。
  const tokenMatch = appHtml.match(/window\.__XH_APP_TOKEN__\s*=\s*"([^"]+)"/);
  const appToken = tokenMatch ? tokenMatch[1] : "";

  /** 独立模式标记：bridge.js 只认这一处注入，file:// 直接打开时不会误判。 */
  const standaloneBoot = `<script>window.__XH_STANDALONE__ = ${JSON.stringify({
    toolEndpoint: "/api/tool",
    aiEndpoint: "/api/ai",
    appToken,
    vaultRoot: path.basename(vaultRoot),
  })};</script>`;

  const html = /<\/title>/i.test(appHtml)
    ? appHtml.replace(/<\/title>/i, (m) => `${m}${standaloneBoot}`)
    : standaloneBoot + appHtml;

  // —— 问 AI：默认本地 mock，可用 XH_AI_BASE_URL 接 OpenAI 兼容端点 ——
  const AI_BASE_URL = String(env.XH_AI_BASE_URL || "").replace(/\/+$/, "");
  const AI_MODEL = env.XH_AI_MODEL || "qwen2.5:7b";
  const AI_API_KEY = env.XH_AI_API_KEY || "";

  async function remoteAnswer({ nodeTitle, question, nodeText }) {
    const res = await fetch(`${AI_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(AI_API_KEY ? { authorization: `Bearer ${AI_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        model: AI_MODEL,
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content: "你在回答一张思考画布上的卡片。回答控制在 200 字内，先给结论，再给可执行的下一步，不要空话。",
          },
          {
            role: "user",
            content: `卡片标题：${nodeTitle || "未命名"}\n卡片正文：${nodeText || "（空）"}\n我的问题：${question}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`模型端点返回 ${res.status}`);
    const data = await res.json();
    const answer = data?.choices?.[0]?.message?.content;
    if (!answer) throw new Error("模型端点没有返回正文");
    return String(answer).trim();
  }

  /** 按 id 从真实画布里取节点正文：回答基于磁盘上的卡，而不是前端传一份副本。 */
  async function nodeTextOf(canvasPath, nodeId) {
    try {
      const result = await client.callTool({
        name: "app_load_canvas",
        arguments: canvasPath ? { canvasPath } : {},
      });
      const canvas = result?.structuredContent?.canvas;
      const node = (canvas?.nodes || []).find((item) => item.id === nodeId);
      return String(node?.text || node?.label || node?.file || "");
    } catch {
      return "";
    }
  }

  async function answerFor(body) {
    const started = Date.now();
    const nodeId = String(body.nodeId || "");
    const nodeTitle = String(body.nodeTitle || "");
    const question = String(body.question || "").trim();
    if (!nodeId) throw Object.assign(new Error("缺少 nodeId：问 AI 必须指向一张真实的卡"), { status: 400 });
    if (!question) throw Object.assign(new Error("问题为空"), { status: 400 });
    const nodeText = await nodeTextOf(body.canvasPath, nodeId);
    const answer = AI_BASE_URL
      ? await remoteAnswer({ nodeTitle, question, nodeText })
      : mockAnswer({ nodeTitle, question, nodeText });
    return {
      nodeId,
      nodeTitle,
      question,
      nodeTextChars: Array.from(nodeText).length,
      answer,
      model: AI_BASE_URL ? `remote:${AI_MODEL}` : "local-mock",
      elapsedMs: Date.now() - started,
    };
  }

  async function serveVaultFile(res, urlPath) {
    let rel = "";
    try {
      rel = decodeURIComponent(urlPath.replace(/^\/vault\/?/, ""));
    } catch {
      json(res, 400, { error: "路径编码不合法" });
      return;
    }
    const target = path.resolve(vaultRoot, rel);
    if (target !== vaultRoot && !target.startsWith(vaultRoot + path.sep)) {
      json(res, 403, { error: "越界访问被拒绝" });
      return;
    }
    try {
      const data = await fs.readFile(target);
      res.writeHead(200, {
        "content-type": MIME[path.extname(target).toLowerCase()] || "application/octet-stream",
        "content-length": data.length,
        "cache-control": "no-store",
      });
      res.end(data);
    } catch {
      json(res, 404, { error: `工作区里没有 ${rel}` });
    }
  }

  let closePromise = null;
  let activeServer = null;

  async function close() {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      if (activeServer) {
        await new Promise((resolve) => {
          activeServer.close(() => resolve());
          for (const socket of sockets) socket.destroy();
          sockets.clear();
        });
      }
      await Promise.race([
        client.close().catch(() => {}),
        new Promise((resolve) => { setTimeout(resolve, 2000); }),
      ]);
      await Promise.race([
        Promise.resolve(transport.close?.()).catch(() => {}),
        new Promise((resolve) => { setTimeout(resolve, 800); }),
      ]);
    })();
    return closePromise;
  }

  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-length": Buffer.byteLength(html),
        "cache-control": "no-store",
      });
      res.end(html);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      json(res, 200, {
        ok: true,
        vault: path.basename(vaultRoot),
        tools: toolList.length,
        ai: AI_BASE_URL ? `remote:${AI_MODEL}` : "local-mock",
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/shutdown") {
      if (!isLoopback(req)) {
        json(res, 403, { error: "只允许本机关闭" });
        return;
      }
      json(res, 200, { ok: true });
      setTimeout(() => { close().finally(() => process.exit(0)); }, 20);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/vault/")) {
      await serveVaultFile(res, url.pathname);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/tool") {
      try {
        const body = await readBody(req, BODY_LIMIT);
        const name = String(body.name || "");
        if (!toolList.some((tool) => tool.name === name)) {
          json(res, 404, { error: `未知工具 ${name}` });
          return;
        }
        const args = { ...(body.arguments || {}) };
        // 本地桥就是这台机器的宿主：缺少凭证时替界面补上，服务端照常校验。
        if (appToken && !args.appToken) args.appToken = appToken;
        const result = await client.callTool({ name, arguments: args });
        const text = (result?.content || [])
          .filter((item) => item && item.type === "text")
          .map((item) => item.text)
          .join("\n");
        json(res, 200, {
          isError: Boolean(result?.isError),
          text,
          structuredContent: result?.structuredContent || null,
        });
      } catch (err) {
        json(res, err.status || 500, { error: err.message || String(err) });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/ai") {
      try {
        json(res, 200, await answerFor(await readBody(req, BODY_LIMIT)));
      } catch (err) {
        json(res, err.status || 500, { error: err.message || String(err) });
      }
      return;
    }

    json(res, 404, { error: "没有这个路由" });
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  activeServer = server;

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = address && typeof address === "object" ? address.port : port;
  const shownHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const url = `http://${shownHost}:${actualPort}/`;

  if (!quiet) {
    console.log(`[standalone] 画布独立模式已启动：${url}?page=canvas`);
    console.log(`[standalone] 工作区：${vaultRoot}`);
    console.log(`[standalone] 工具 ${toolList.length} 个；问 AI：${AI_BASE_URL ? `远程 ${AI_MODEL}` : "本地 mock"}`);
  }

  return {
    url,
    port: actualPort,
    host,
    vaultRoot,
    toolCount: toolList.length,
    close,
  };
}

// —— 命令行入口：被直接运行时才拉起服务，被 import 时只导出上面的函数 ——

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invoked && invoked.toLowerCase() === SELF_PATH.toLowerCase()) {
  startStandaloneServer({ args: process.argv })
    .then((instance) => {
      let leaving = false;
      const shutdown = async (code = 0) => {
        if (leaving) return;
        leaving = true;
        await instance.close();
        process.exit(code);
      };
      process.on("SIGINT", () => shutdown(0));
      process.on("SIGTERM", () => shutdown(0));
      process.on("SIGHUP", () => shutdown(0));
    })
    .catch((err) => {
      console.error(`[standalone] 启动失败：${err && err.message ? err.message : err}`);
      process.exit(1);
    });
}
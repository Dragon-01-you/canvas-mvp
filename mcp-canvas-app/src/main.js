/**
 * 入口：React 挂载第 3 页稿桌。
 * 宿主先推 tool input / result；若 1.5s 没有消息，则主动拉默认画布兜底。
 * 独立预览（不在宿主里）时安全降级为只读工作台，不抛错、不白屏。
 */

import { createRoot } from "react-dom/client";
import { createBridge } from "./mcp/bridge.js";
import { App } from "./ui/App.jsx";

const bridge = createBridge();
const host = document.getElementById("root");

if (host) {
  host.textContent = "";
  createRoot(host).render(<App bridge={bridge} />);
}

/**
 * 入口：把桥接层与渲染层接起来。
 * 宿主先推 tool input / result；若 1.5s 没有消息，则主动拉默认画布兜底。
 */

import { createBridge } from "./mcp/bridge.js";
import { createRenderer } from "./ui/renderer.js";
import { buildSixZoneTemplate } from "./core/layout.js";

const bridge = createBridge();
const renderer = createRenderer({ bridge });

let settled = false;

bridge.onToolInput = (args) => {
  settled = true;
  renderer.handleToolInput(args);
};

bridge.onToolResult = (params) => {
  settled = true;
  renderer.handleToolResult(params);
};

bridge.onStatus = (message) => renderer.toast(message, 2600);

bridge.onHostContext = (ctx) => {
  if (ctx && ctx.theme) document.documentElement.dataset.theme = ctx.theme;
};

function mountDemo() {
  const tpl = buildSixZoneTemplate({ nodes: [] });
  renderer.setData({
    canvasPath: "演示画布.canvas",
    canvas: { nodes: tpl.nodes, edges: tpl.edges },
    meta: tpl.meta,
    mtimeMs: 0,
  });
}

async function boot() {
  renderer.mount(document.getElementById("app"));
  const connected = await bridge.connect();

  if (!connected) {
    if (new URLSearchParams(location.search).has("demo")) mountDemo();
    return;
  }

  setTimeout(async () => {
    if (settled) return;
    try {
      const res = await bridge.loadCanvas();
      settled = true;
      renderer.setData(res);
    } catch (err) {
      renderer.toast(`读取画布失败：${err.message || err}`, 3200);
    }
  }, 1500);
}

boot().catch((err) => {
  renderer.toast(`启动失败：${err.message || err}`, 4000);
});

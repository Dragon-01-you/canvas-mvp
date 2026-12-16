# 01 图片 / SVG / PDF / 文件节点一出现就白屏

Type: task
Status: 已归档（已完成）

- 现象：任一 `type: "file"` 节点都会让整页白屏，控制台 `ReferenceError: useRef is not defined`。
- 定位：`mcp-canvas-app/src/ui/MediaNode.jsx` 第 1 行缺 `useRef` 导入，第 113 行 PDF 预览用到 `useRef("")`。
- 修复：第 1 行补为 `import { memo, useEffect, useRef, useState } from "react";`，重建 `dist/app.html`。
- 验收：单 PNG、`.svg` 文件节点、PDF 节点、混合画布均在真实画布加载且无红错；`npm test` 75 组通过。
- 未验项：断网 / 独立预览的可见提示未单独模拟。

## 进展与批注

2026-12-16：已修并复测通过。验收截图见 `docs/demo/screens/lab/60~64`。这是本轮唯一直接改源码的地方，因为改动只有一行导入且用户允许「理想化只修一行但要 Git 同步」。

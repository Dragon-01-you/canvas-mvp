# ADR 0004：升级为本地 MCP 服务唯一写者、右侧 MCP App 轻量画布与双轨存储

- **日期**：2026-12-12
- **状态**：已拍板（正式取代 `ADR 0003` 中的 `A1` 与 `B1` 界面方案）

## 背景与待解决矛盾

1. 旧方案 [0003-obsidian-single-writer-and-dual-track-detective.md](0003-obsidian-single-writer-and-dual-track-detective.md) 采用「Obsidian 当唯一写者 + `Obsidian Local REST API`」且前 4 周不自建画布界面，但在真实使用中暴露出两个无法绕开的卡点：
   - **无法放进聊天右侧并实时改**：原生 Obsidian 桌面窗口在物理上无法嵌入 Antigravity 对话右侧，模型调工具后也无法驱动左侧对话、右侧画布同屏实时生长。
   - **缺乏人机局部协同与视觉深度**：原生画布无法自定义 2 档景深缩放、无框标题/图片混排、圈选局部同步给模型、以及高工艺极简光学纸面视觉。
2. 同时，查证 Antigravity 内置技能 `mcp-app-development` 确认：Antigravity 原生支持 `MCP App`（基于模型上下文协议 `MCP` 的交互式应用）直接挂载在右侧 `aux_pane`（右侧辅助栏位）与模型双向实时同步；另外直接把扩展字段写进 `.canvas` 会被原生 Obsidian 保存时整块删光，而沙盒前端直接读本地 `file://` 图片会被默认内容安全策略 `CSP` 拦截。

## 决策（6 条架构拍板）

1. **唯一写者升级（新 `A1`）**：
   - 由本机轻量 `MCP` 服务（`mcp-canvas-app/server.mjs`，采用标准输入输出 `stdio` 通信）作为工作区内 `.canvas` 与配套扩展文件的**唯一写者**。
   - 每次写入必须校验原文件修改时间戳（`mtimeMs`）与内容哈希；若检测到已被外部程序（如 Obsidian）改过，**拒绝覆盖原文件**，自动另存为 `原文件名.conflict.canvas`，并在右侧画布顶部弹出实色提示条 `检测到外部修改 · [重新加载最新画布]`，杜绝静默覆盖丢数据。
2. **元数据双轨存储**：
   - 主体节点、分组与连线严格按标准 `JSON Canvas 1.0`（开放画布数据格式）写入 `xxx.canvas`，**绝不注入非官方扩展字段**。
   - 视觉与交互扩展数据（`frameless` 无框标题/图片标记、`edgeCurve` 为 `"ortho"` 折线或 `"curve"` 轻弧线、`annotations` 轻量可缩放矢量图形 `SVG` 标注笔迹、`aiHighlight` 定位微光标记）按节点或连线 `ID` 映射，独立存储在同目录 `xxx.canvas.meta.json`；每次加载自动清理已不存在于 `.canvas` 的孤立 `ID`。原生 Obsidian 无论怎样打开、拖动、保存 `.canvas`，视觉扩展样式均 100% 保留。
3. **右侧载体与静态资源代理（新 `B1`）**：
   - 以 Antigravity 原生 `MCP App`（`aux_pane`）加载由构建产出的单文件页面 `dist/app.html`（MIME 类型 `text/html;profile=mcp-app`，`hideFloatingComposer: true`）。
   - `V1` **砍掉**多文件子白板下钻（延后至 `V2`），死磕单 `.canvas` 文件的极致解题手感。
   - 通过应用专用工具 `app_read_vault_asset`（仅前端可调 `visibility: ["app"]`）代理读取工作区内的本地图片（转 `Base64 data: URI`，单图上限 `4 MiB`，严防 `../` 路径穿越）与 `.md` 笔记全文，彻底满足默认 `CSP`（`default-src 'none'`）。
4. **4 模块源码拆分保上限**：
   - 构建产物是单文件 HTML，但源码强制按 4 个职责模块 + 侦探模块拆开维护，再经 `esbuild` 打包内联：
     - `src/core/canvas-store.js`：标准 `.canvas` + `.canvas.meta.json` 协议读写与孤立 `ID` 清理；
     - `src/core/layout.js`：`8px` 网格轻吸附、一键等距排齐、一键铺开 6 分区解题骨架、折线/轻弧线路由；
     - `src/ui/renderer.js`：光学纸面层级、2 档景深缩放、无框标题/图片、底部纯图标紧凑坞（`<= 360px`）、左侧可折叠画框目录、轻量标注与圈选笔；
     - `src/mcp/bridge.js`：先注册回调再 `app.connect()`、双向同步、框选传上下文（`updateModelContext` / `sendMessage`）、AI 局部改卡微光提示。
5. **单一暗线侦探引擎**：
   - 由 `mcp-canvas-app/src/core/detective.js` 唯一接管（100% 只读观测，写快照日志至 `.scratch/detective/watch-log.jsonl`），覆盖 4 条规则：`A1_右半偏科`、`A2_孤立卡过多(>=5)`、`A3_单卡超300字`、`A4_产出区空置(左>=5且区4=0)`。
   - 原 `test-vault/detective_watch.py` 标为阶段 2 离线归档备用脚本，绝不维持两套并行的侦探判定逻辑。
6. **主题定位与演示案例严格分离**：
   - 通用主题：面向个人「输入 → 处理 → 输出」中**加工处理环节**的左聊右画本地工作台（覆盖学习理解、内容创作、商业画布）。
   - 本周可替换实操案例：「普通人看到收费白板/工具贵或不顺手 → 理清真需求 → 选开放底座 → 判值不值得 → 只改最痛 20% 拿回主动权」。

## 替代方案与保留兼容

- 原计划的 `Obsidian Local REST API` 与前 4 周不建界面方案已整体退役，但底层仍坚持开放 `JSON Canvas 1.0` + 本地普通 `.md` 文件夹存储，确保所有产出在脱离本画布后依然可用原生 Obsidian 直接打开管理。

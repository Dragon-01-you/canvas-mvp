![xh-draftboard 画布截图：一张讲透「工程思维写作」的思考画布，含 4 张矢量蓝图、6 张卡片与 4 条带标签的连线](assets/canvas-teaching.jpg)

# XH-思维稿桌 · xh-draftboard

*Local-first thinking canvas for AI agents — JSON Canvas 1.0, Obsidian-compatible, permissioned MCP writes.*

**给本地 AI 代理（Antigravity / Claude Code 等）的一张思考画布：文件留在你自己的文件夹里，AI 改之前要先过权限。**

[中文](README.md) · [English](README_EN.md) · [定位](POSITIONING.md) · [信息架构](MESSAGE.md) · [文档索引](#文档索引)

[![CI](https://github.com/Dragon-01-you/xh-draftboard/actions/workflows/ci.yml/badge.svg)](https://github.com/Dragon-01-you/xh-draftboard/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-20%2B-brightgreen.svg)](#环境要求)
[![Version](https://img.shields.io/badge/version-1.2.0-blue.svg)](mcp-canvas-app/package.json)
[![Stars](https://img.shields.io/github/stars/Dragon-01-you/xh-draftboard?style=social)](https://github.com/Dragon-01-you/xh-draftboard)

---

## 这是什么

一张存在你电脑本地普通文件夹里、可以挂在任意支持 MCP 的 AI 代理旁边的**无限思考画布**。

- **数据是开放文件**：标准 JSON Canvas 1.0 的 `.canvas`（Obsidian 原生能打开），样式与审批扩展另存同名 `.canvas.meta.json`；
- **AI 写入有边界**：本地 MCP 服务是唯一写者，三档权限（完全开放 / 智能保护 / 逐步拦截）+ 节点锁定 + 改前审批 + 时间戳冲突拒写；
- **教法不在代码里**：`DEFAULT-AGENT-PLAYBOOK.md` 是极薄总控，`test-vault/skills/*.card.md` 是带 `trigger` 的方法卡，增删改卡片即换教法。

### 它能回答 5 个问题

| # | 你会问 | 这里怎么答 |
|:---:|---|---|
| 1 | 本地 AI 能不能直接改我的画布？ | 能，但要过三档权限、节点锁定与改前审批（`mcp-canvas-app/server.mjs`） |
| 2 | 数据存在哪、会不会锁死？ | 本地普通文件夹里的 `.canvas` 文件，Obsidian 随时打开，导出即目录 |
| 3 | 换一套教学方法要改代码吗？ | 不用，改 `test-vault/skills/*.card.md` 方法卡即可 |
| 4 | 只能用 Antigravity 吗？ | 任何支持 MCP 的宿主都能连；画布是单文件 `dist/app.html`（<1 MiB，零外链） |
| 5 | AI 改乱了怎么办？ | 改前审批 + 30 步快照撤销 + 外部改动冲突拒写另存 `.conflict.canvas` |

## 截图

| 日间 · 教学画布 | 夜间 · 同一张画布 |
|---|---|
| ![日间教学画布](assets/canvas-teaching.jpg) | ![夜间教学画布](assets/canvas-night.jpg) |

![混合画布：文本卡、图片卡、长文卡、分组框、待拍板卡](assets/canvas-lab.jpg)

真实运行截图，画布文件是 `test-vault/05-工程思维写作.canvas` 与修复测试用的混合画布。

## 目录

- [这是什么](#这是什么)
- [截图](#截图)
- [快速开始](#快速开始)
- [工作原理](#工作原理)
- [技术实现](#技术实现)
- [对比同类项目](#对比同类项目)
- [实际案例](#实际案例)
- [常见问题](#常见问题)
- [路线图](#路线图)
- [参与贡献](#参与贡献)
- [已知限制](#已知限制)
- [文档索引](#文档索引)
- [许可](#许可)

## 快速开始

### 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 20 | 运行本地 MCP 服务与构建脚本 |
| npm | ≥ 10 | 安装依赖（`npm ci`） |
| 一个支持 MCP 的宿主 | — | Antigravity（右侧 aux_pane）、Claude Code、Cursor 等 |

### 三步上手

```bash
# 1. 安装依赖，跑通 75 组冒烟断言
cd mcp-canvas-app
npm ci
npm test

# 2. 启动本地 MCP 服务（画布唯一写者）
node server.mjs --root ../test-vault

# 3. 重新构建单文件画布（可选；产物 dist/app.html 约 868 KiB，零外链）
npm run build
```

在宿主里登记这个 MCP 服务（路径换成你的绝对路径）：

```json
{
  "mcpServers": {
    "xh-draftboard": {
      "command": "node",
      "args": [
        "/absolute/path/to/xh-draftboard/mcp-canvas-app/server.mjs",
        "--root", "/absolute/path/to/your-vault"
      ]
    }
  }
}
```

`--root` 指向你的画布目录，不给就默认用仓库里的 `test-vault/`。不想接宿主，也可以直接用浏览器打开 `mcp-canvas-app/dist/app.html` 独立预览（只读，写入需要宿主凭证）。

## 工作原理

```mermaid
flowchart LR
    H["MCP 宿主<br/>Antigravity / Claude Code 等"] <--> S["本地 MCP 服务 server.mjs<br/>唯一写者 · 权限判定 · 冲突检测"]
    S <--> C["xxx.canvas<br/>标准 JSON Canvas 1.0"]
    S <--> M["xxx.canvas.meta.json<br/>样式 · 权限档 · 审批记录"]
    S --> A["dist/app.html<br/>单文件画布（React + @xyflow/react）"]
    C -. "Obsidian 原生可开" .-> O["Obsidian"]
```

| 层 | 是什么 | 文件 |
|---|---|---|
| 底层软件 | 只守物理安全与开放零件，不写死教学步骤 | `mcp-canvas-app/` |
| 极薄总控 | 会话前检、按词匹配、模糊度路由、外部模型边界 | `DEFAULT-AGENT-PLAYBOOK.md` |
| 可替换方法卡 | 每张带 `trigger` 与「解决什么 / 怎么做 / 适用边界」 | `test-vault/skills/*.card.md` |

**三档写入权限**（顶部胶囊随时切换）：

| 档位 | 手写 / 锁定节点 | 改、移、删旧卡 | 空白区新增 |
|---|---|---|---|
| 完全开放 | 可改，可一键撤销 | 直接落位 | 直接落位 |
| 智能保护（默认） | 禁碰 | 先预览审批 | 放行，可撤销 |
| 逐步拦截 | 禁碰 | 每步先确认 | 每步先确认 |

## 技术实现

| 技术 | 用途 |
|---|---|
| Node.js + `@modelcontextprotocol/sdk` | 本地 stdio MCP 服务（17 个工具）与 MCP App 资源 |
| `@modelcontextprotocol/ext-apps` | 宿主侧栏挂载与双向同步 |
| React 18 + `@xyflow/react` | 无限画布、节点、连线、缩放 |
| `esbuild` | 打包成单文件 `dist/app.html`（零外链，< 1 MiB） |
| JSON Canvas 1.0 | 画布文件格式，Obsidian 原生兼容 |
| 冒烟断言脚本 | `mcp-canvas-app/test/smoke.test.mjs`，75 组断言，全程在临时目录跑 |

## 对比同类项目

| 能力 | xh-draftboard | Obsidian Canvas | Heptabase | Miro |
|---|:---:|:---:|:---:|:---:|
| 本地普通文件夹 / 开放格式 | ✅ JSON Canvas 1.0 | ✅ | ❌ 云端 | ❌ 云端 |
| AI 通过 MCP 读写同一份画布 | ✅ | ❌ 无官方接口 | ⚠️ 云端 AI | ⚠️ 有 AI，无写入授权 |
| AI 写入审批 / 节点锁定 | ✅ 三档权限 | ❌ | ❌ | ❌ |
| 方法卡可替换（改教法不改代码） | ✅ | ❌ | ❌ | ❌ |
| 多人实时协作 | ❌ | ❌ | ⚠️ | ✅ |
| 移动端 / 云同步 | ❌ | ⚠️ | ✅ | ✅ |
| 成熟度 | 🚧 开发中 v1.x | ✅ 多年 | ✅ | ✅ |

## 实际案例

`test-vault/05-工程思维写作.canvas` 是一张完整教学样张：把「我觉得」改写成「约束下的选择」。

画布文件就是下面这样的 JSON Canvas 1.0（节选）：

```json
{
  "nodes": [
    { "id": "b_overview", "type": "text", "x": 36, "y": 36, "width": 864, "height": 298,
      "text": "<svg viewBox=\"0 0 1040 360\" ...>" }
  ],
  "edges": [
    { "id": "e_overview_case", "fromNode": "b_overview", "fromSide": "bottom",
      "toNode": "b_case", "toSide": "top", "toEnd": "arrow", "label": "拿一个真实选择来量" }
  ]
}
```

- 4 张内联 SVG 矢量蓝图（总图 / 案例板 / 改写板 / 自检表）+ 6 张卡片 + 4 条带标签的连线 + 1 个分组框；
- 11 个节点、1 张待拍板前沿卡、1 张 363 字范文长文卡（双击进居中纸面读全文）；
- 夜间模式下 0 个写死白底的矩形，线字自动跟主题变色；
- 另有 `test-vault/01-实战测试画布.canvas` 与 4 张方法卡（模糊需求澄清 / 双向钢人论证 / 报错三层纠偏 / 撤助重做与收口）。

## 常见问题

<details>
<summary>它和 Obsidian 是什么关系？</summary>

画布文件是标准 JSON Canvas 1.0，Obsidian 可以直接打开、拖动、保存。扩展样式存在同目录的 `.canvas.meta.json`，Obsidian 保存 `.canvas` 不会把它们删掉。
</details>

<details>
<summary>AI 真的会改我的东西吗？</summary>

默认「智能保护」：手写内容与已锁定节点禁碰；改、移、删旧卡必须先预览审批；空白区新增放行且可撤销。每次写入都带 `expectedMtimeMs`，文件被外部改过就拒写并另存 `.conflict.canvas`。
</details>

<details>
<summary>数据存在哪？</summary>

就在你指定的 `--root` 目录里：`xxx.canvas` + `xxx.canvas.meta.json` 成对出现。没有账号，没有云数据库，MCP 服务只在本机跑 stdio。
</details>

<details>
<summary>支持哪些 AI 宿主？</summary>

任何支持 MCP 的宿主都能连 `server.mjs`。交互式画布（MCP App）目前挂在 Antigravity 右侧 `aux_pane`；`dist/app.html` 也可以直接打开做只读预览。
</details>

<details>
<summary>为什么叫 xh-draftboard？</summary>

XH = 芯火（作者代号），draftboard = 稿桌。仓库名 `xh-draftboard`，产品名「XH-思维稿桌」，两者指同一个项目。
</details>

<details>
<summary>现在能日常用了吗？</summary>

开发中（v1.2.0）。核心链路已跑通：MCP 读写、三档权限、双轨存储、方法卡、知识卡片收口与回退、75 组断言。还没做完的见[路线图](#路线图)。
</details>

## 路线图

- [x] 本地 MCP 服务 + 双轨存储（`.canvas` + `.canvas.meta.json`）
- [x] 三档权限 / 节点锁定 / 改前审批 / 冲突拒写
- [x] React + `@xyflow/react` 画布，单文件 < 1 MiB、零外链
- [x] 方法卡机制：`DEFAULT-AGENT-PLAYBOOK.md` + 4 张默认卡
- [x] 知识卡片库页、收口成卡、30 步快照与回退
- [x] 教学样张：工程思维写作
- [x] CI：Node 20 / 22 矩阵 + 75 组冒烟断言
- [ ] 大长文件全文读取入口
- [ ] 分组框真容器
- [ ] 蓝图节点语义缩放
- [ ] 自由画笔 / 墨迹层（方案待选）
- [ ] 配色系统替换（Flexoki 映射）
- [ ] 英文界面
- [ ] V2：多文件子白板跳转
- [ ] 一键安装的分发方式（npm / 单文件下载）

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。改完代码先在 `mcp-canvas-app/` 里跑 `npm test`（75 组断言，全部在临时目录跑，不会碰 `test-vault/`）。

## 已知限制

- 没有多人实时协作、云同步与移动端；
- 需要本机装 Node 20+，要跑命令行；
- 交互式画布目前只验证过 Antigravity 的 `aux_pane` 宿主；
- 界面文字目前只有中文；
- 项目仍在 v1.x，接口与文件格式可能微调。

## 文档索引

- [定位（POSITIONING.md）](POSITIONING.md)：给谁、替代谁、凭什么
- [信息架构（MESSAGE.md）](MESSAGE.md)：一句话、三根支柱、六条异议
- [内部总设计（原 README）](docs/design/MASTER-DESIGN.md)：总目标锁、架构拍板、v1.2 交互补丁
- [架构决策记录](docs/adr/)：0001–0005
- [领域术语表](GLOSSARY.md)
- [默认智能体总控手册](DEFAULT-AGENT-PLAYBOOK.md)
- [开发规格](docs/spec/canvas-mvp-spec-v1.1.md)
- [修复记录与教学样张说明](docs/demo/v3.4-修复记录与教学样张说明.md)
- [给 AI 的机器入口（llms.txt）](llms.txt)

## 许可

[MIT](LICENSE) © 2026 Dragon-01-you

# V1 页面结构、上下左右栏位清单与生图提示词

> **对应阶段**：第 2b 步（原型前置清点）
> **视觉底色原则**：遵循极简原则（去噪、留白、清晰层级）；中性暖灰纸面 `#F6F4F1`（夜间深炭黑 `#0A0A0A`）+ 唯一克制强配色橙 `#E8540F`（仅用于当前焦点、单步确认提示、待审批提案徽章与激活态）。背景支持切换，默认使用**点阵（Dot Grid）**或**瑞士微网格（Swiss Grid）**。

---

## 一、全局只保留 2 个主视图 + 3 个可收起抽屉

### 主视图 1：知识卡片库页（首页 / 双层资产入口）

| 区域 | 放什么控件 | 点了 / 操作后怎么呈现 |
|---|---|---|
| **上方极简条** | 左：工作台名称与本地仓库路径；中：关键词搜索框 + 状态筛选胶囊（全部 / 思考中 / 待手写收口 / 已归档）；右：主按钮「新建问题画布」 | 点筛选立即过滤封面；点「新建问题画布」弹出极轻的 1 行起手卡（选「已有具体难题直接开干」或「目标还模糊先聊两句再开」），随后进入主视图 2 |
| **中间卡片网格区** | 双层知识卡片封面：标题（未命名时展示 AI 拟定的暂定标题）、1 句问题锚点、状态徽标、3 个手写核心字段完成度小点 | **单击卡片主体** → 丝滑打开内层「思考画布页」；<br>**点卡片右上角「查看 / 手写封面」** → 右侧滑出外层知识卡片编辑抽屉，不用进画布就能补全「解决什么 / 怎么做 / 适用边界」 |
| **空态（针对新手）** | 当本地还没有任何卡片时，中间不留白茫茫一片 | 显示居中起手卡片：「写下今天卡住你的 1 个真实问题」输入框 + 1 个可一键试玩的示例工作包 |

---

### 主视图 2：思考画布页（主战场 · 兼容 480px 窄右侧栏与 1280px+ 独立分屏）

| 方位 | 常驻 / 收起状态 | 里面放什么控件 | 点了怎么呈现 |
|---|---|---|---|
| **背景画布（全屏底层）** | 全屏可无限平移缩放（默认可收起周围所有抽屉，只留最轻的条） | `@xyflow/react` 节点、连线、分组框与锚定笔迹；默认**点阵**背景 | 可在左上角或左侧抽屉切换为「点阵 / 瑞士微网格 / 纯净纸面」 |
| **上方轻条（Top Bar）** | 常驻顶部（窄栏自动折叠次要文字只留图标） | 左：`← 卡片库` 返回；<br>中：**当前问题锚点标题**（永远提醒最初要解决的问题）；<br>右：`保存状态微标` + **三档 AI 权限开关胶囊**（开放 / 智能保护 / 逐步拦截）+ **待审批提案徽章**（有待审改动时亮克制橙点与数字）+ `收口成知识卡` 按钮 | 点返回 → 自动存盘并回到主视图 1；<br>双击问题锚点 → 原地修改当前锚定问题；<br>点三档权限胶囊 → 立即切换并弹出 1 句轻提示说明当前拦截边界；<br>点提案徽章 → 打开右侧「AI 变更审批抽屉」；<br>点「收口成知识卡」→ 打开右侧「知识卡片手写收口表单」 |
| **左侧抽屉（Left Drawer）** | **默认收起**（靠左上角小图标点开，不占思考空间） | 两个轻切签：<br>1. **路径导航**（按分区 Frame / 关键节点列目录）；<br>2. **画布设置与新手引导**（切换点阵/瑞士网格/纯纸、明暗主题、唤醒/清空 3 步起手引导卡） | 点某个分区或节点条目 → 画布平滑定位聚焦到对应节点位置；<br>点背景或引导按钮 → 即时生效切换 |
| **右侧抽屉（Right Drawer）** | **默认收起**，同一时间只滑出以下 3 个面板中的 1 个 | **面板 A · AI 变更审批（点击橙色徽章）**：逐条列出 AI 想改/移/删的旧节点 Diff（红删绿增对比）；<br>**面板 B · 局部追问预览（点卡片「问 AI」）**：列出本次送出的最小祖先上下文（`问题锚点 + 当前卡 + 上游主线`，其余标「由 AI 按需读取」）；<br>**面板 C · 收口成知识卡片表单**：标题栏（留空可由 AI 自动拟题占位）+ 3 个留白手写区（`解决什么问题` / `我是怎么走通的` / `下次适用边界`） | 面板 A：逐条点「批准 / 拒绝」，或底部「全部批准 / 全部拒绝」，批准后瞬间写入画布并可撤销；<br>面板 B：可一键发给已挂载的本地 Agent 或复制上下文，同时保留「附加全板摘要」勾选框；<br>面板 C：点「暂存草稿」允许留白，点「确认归档为资产」检查 3 个手写区是否至少填妥核心判断 |
| **下方悬浮工具坞（Bottom Dock）** | **默认居中悬浮**（可一键折叠成一个小圆钮），窄栏自动收折次要操作 | 左组工具：选择 / 拖动手 / 新建卡片 / 新建分组 / 连线 / 画笔（钢笔 / 荧光笔 / 橡皮 + 3–4 个克制色点）；<br>右组动作：撤销 / 重做 / 全览适应画布（Fit View）/ 缩放比例数字 | 点「新建卡片」→ 鼠标在画布点哪里就原地打开新卡片直接输入（不弹大黑框、支持中文输入法防误触）；<br>点「画笔」→ 顶部浮出一行细画笔条并锁住画布拖动，画完点「选择」恢复 |

---

## 二、画布内元素的点击与状态呈现（拒绝黑盒代做）

| 你在画布上点的元素 | 当下呈现效果（点完看到什么） |
|---|---|
| **单击某张卡片** | 卡片外框亮起清晰的深炭/橙细描边，正上方浮出极简「单卡悬浮条」：**[锁/解锁]、[设为双轨验真点 ✓]、[圈选问 AI]、[更多]** |
| **双击某张卡片** | 不弹厚重弹窗，**直接在卡片原地变成可编辑文本框**，支持 Markdown 轻量排版与中文输入法自由选词，点卡片外自动收起 |
| **点击「双轨验真点 ✓」** | **理论卡**展开「先猜后揭 / 一句话脱稿复述」输入条，AI 只在旁贴 1 张极短橙色盲区便签；**实操卡**展开「真结果回填对比槽」（左：事前预测，右：贴入真实运行截图/报错/成绩），比对差值后由人决定下一步怎么调整 |
| **父节点内容被修改后** | 所有从它连出去的下游卡片左上角自动出现一枚极轻的**「上游已变」小圆标**（悬停显示哪张上级卡被改过，点一下即确认已读并消除） |
| **点击 AI 画出的 `SVG` 图解卡（或未来活微件）** | 静止态下可以顺滑拖动整个节点不卡顿；点击「聚焦查看 / 进入交互」后卡片放大或亮克制橙边并锁住画布手势，按 `Esc` 或点画布空白立刻退回 |
| **AI 用画笔圈选某张卡（`circle` / `arrow` / `bracket`）** | 圈注默认**锚定在对应节点坐标上**——你手拖着把卡片挪去别处、或者拉大卡片尺寸，AI 画的圈和箭头跟着卡片走、绝不飞掉 |

---

## 二·附、让对话真正学到东西的 4 块防代做机制（载体给零件，节奏由可插拔 Skill 驱动）

> **载体与流程解耦声明**：画布只提供通用卡片零件（折叠路标、双层预测槽、实证对比槽），不把用户锁死成单一学习机器；下面这套衔接 `selflearn-light` 的攻坚节奏由默认可插拔 Skill 驱动，随时可切回纯自由画布。

1. **开局分流 + 摸底与周期拆解**：收到需求后先判「模糊想法 vs 明确卡点」，再用 3 格极简摸底（`卡在哪 / 已懂到哪 / 跑通长什么样`）测清人所在位置与目标；若**两周内能完成**，直接展开完整路径；若**超过两周**，拆成阶段里程碑并只展开当前阶段，其余阶段保持折叠路标，绝不把通用全套步骤一次性糊满屏幕。
2. **先猜后揭（预测卡）**：遇到核心机制卡点时，上半截挖空 1 步写下 10 秒直觉猜测，点「揭晓对照」才展开下半截真相与图解并排比对（同时保留灰色小字「直接看」逃生口，防卡死劝退）。
3. **双轨验真点（理论 vs 实操绝不混为一谈）**：
   - **理论 / 概念类**：支持「一句话脱稿复述验真」，AI 不长篇说教，只在卡片旁贴 1 张极短的克制橙色「盲区便签」点出漏掉的关键条件；
   - **实操 / 动手类**：严禁只靠嘴上复述打勾！卡片底部直接提供**「真结果回填对比槽」**——左边固定显示事前预测，右边供用户离开画布亲手实操后把真实截图、报错日志或实测成绩贴回来，直观看清“我想的 vs 真跑出来的”差值，再决定怎么调整当前阶段。
4. **亲手跑通 → 才点亮导出 Skill / 自动化**：画布顶部有一条极细的 4 段进度脉络（`摸底定标 → 拆解验证 → 实操/复述验真 → 手写知识卡`），「导出为可复用自动化 Skill」入口默认呈柔和灰态，只有亲手走完验真并填好外层知识卡片后才点亮。

---

## 三、可直接用于生图的 2 段高保真视觉参考提示词

> **用法说明**：先凭下面两段提示词生出 2 张参考图看视觉手感（你发给 ChatGPT 生图，或确认后由本机生图工具出图均可）。图定调后，再交给 `doubao` CLI 严格照图做出可点击交互原型。

### 提示词 1：主视图 2「思考画布页」（含防代做双轨验真卡与折叠路标，建议优先出这张）

```text
High-craft minimalist UI design mockup for a local-first AI thinking & problem-solving canvas desktop workspace.
Style: Extreme minimalism (warm off-white paper canvas #F6F4F1 with crisp Swiss dot-grid background, deep charcoal text #1B1A18, subtle multi-layered optical paper card shadows with 1px hairline borders, and ONLY ONE restrained burnt-orange accent color #E8540F reserved strictly for active focus, pending AI approval badge, and verification blindspot cues). Zero neon glow, zero pastel clutter, zero heavy glassmorphism.

Layout & Content (uncluttered, generous breathing room):
1. Top slim bar: Left has "← 卡片库"; center displays a slim 4-stage progress indicator ("摸底定标 → 拆解验证 → 实证验真 → 知识卡") alongside the anchored problem title "当前锚点：搞清 CSS flex 与定位为何盖不住图片"; right displays a subtle "已存本地" badge, a 3-mode permission pill switch ("开放 | 智能保护(高亮) | 逐步拦截"), an orange badge "待审批 2", and a crisp button "收口成知识卡".
2. Center infinite dot-grid canvas showing a clear top-to-bottom problem-solving flow:
   - Top Card (pinned with tiny lock icon): "起手摸底 & 预期" showing user's starting position, time scope (<= 2 weeks), and upfront hypothesis, with checked badge "✓ 已定标".
   - Middle Card (Predict-then-Reveal Card · 先猜后揭): Top half shows user's short 10-second guess ("我猜加了 display:flex 就能叠上去"); bottom half reveals a crisp minimalist vector layer diagram (SVG) contrasting what actually happened.
   - Bottom-left Card (Real-World Verification Card · 实操真结果比对, selected with crisp orange outline + tiny floating bar "[锁定] [双轨验真✓] [问AI]"): Divided cleanly at the bottom into Left ("事前预期") vs Right (pasted small browser layout screenshot "真实运行截图") with a small burnt-orange sticky note next to it reading "盲区：漏了父级 position: relative" and a dashed orange AI-drawn circle anchored around this card.
   - Bottom-right Collapsed Milestone Pill Card: "阶段 2 · 进阶响应式布局（已折叠，本步验真后展开）".
3. Right slim slide-over drawer (solid white paper panel with hairline left border): titled "AI 修改审批 (2)", showing one inline red/green diff preview for an existing card with "批准" and "拒绝" buttons.
4. Bottom floating compact dock: centered pill bar with minimal thin-line icons (Select, Pan, Card, Group, Arrow, Pen, Undo/Redo, 100%).

Language in UI: Simplified Chinese labels, crisp modern sans-serif typography (PingFang SC / Inter). Flat top-down high-resolution UI screenshot aesthetic, Heptabase meets Linear in warm paper minimalism. 16:9 aspect ratio.
```

### 提示词 2：主视图 1「知识卡片库页」（双层知识卡片封面列表）

```text
High-craft minimalist UI design mockup for the home library view of a local-first AI problem-solving knowledge canvas app.
Style: Identical warm off-white paper minimalist aesthetic (#F6F4F1 canvas, pure white elevated cards #FFFFFF with 1px hairline border and whisper-soft shadow, deep charcoal text #1B1A18, single restrained burnt-orange accent #E8540F used sparingly). Clean Swiss grid alignment, generous whitespace.

Layout & Content:
1. Top minimalist header: App title "思考画布 · 本地工作台" with small local folder tag "~/canvas-vault"; below/beside it a clean search bar, filter pills ("全部 | 思考中 | 待手写收口(橙点) | 已归档"), and a solid dark primary button "+ 新建问题画布".
2. Main 3-column card grid (6 refined cards visible): Each card represents a dual-layer Knowledge Card cover:
   - Card Title (e.g., "网易案例：文字压在图片上的三种解法", "本地 MCP 服务防文件覆盖机制")
   - 1-line problem anchor & status pill ("已归档" / "思考中 · 6节点" / "待本人手写边界")
   - Subtle structured preview showing handwritten personal takeaways ("解决什么：... / 边界：...") with a clean indicator showing an inner canvas attached ("点开进入思考画布 →").
3. One card on the right is clicked to reveal a sleek slide-over detail drawer displaying the 3 clean user-written reflection fields ("1. 卡在什么真问题 / 2. 我是怎么解决的 / 3. 下次适用边界") with "打开内层画布" button.

Language in UI: Simplified Chinese labels, sharp vector-level UI screenshot look, zero decorative fluff, 16:9 aspect ratio.
```

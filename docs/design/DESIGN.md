# Quiet Architect's Studio — 质感与设计系统规范（`DESIGN.md`）

> **文档性质**：本项目可长期复用的视觉质感单一真相源（依据 `rico-design-md` 规范编写）。
> **核心原则**：**100% 保留对标原站的物理材质、光学层级、渐变受光、SVG（矢量图形）滤镜与弹簧阻尼手感；只把原站的彩虹撞色统一映射成芯火家族的低饱和暖纸、炭黑、朱红 `#783333` 与焦橙 `#E8540F` 色系。**
> **实证来源**：所有 CSS（层叠样式表）色值、渐变、阴影、缓动曲线与 SVG 滤镜参数均由真实浏览器实测 `ui.byunie.com`、`www.jhey.dev` 并核对本机设计资产 `claude.md`（Anthropic 暖纸分层规范）、`record-club.md`（黑胶实体暖感规范）及 `emil-design-eng`（微交互工程规范）获得，绝不凭空编造。

---

## 0. 为什么上一轮画出来的图「假白」且「书脊像粗糙塑料」？

对照真实浏览器实拍原站后的 4 条铁证：

1. **错误使用 `#FFFFFF` 纯白做纸卡，直接导致惨白反光（假白）**：
   - 原站 `belief-card-deck` 与 Anthropic `claude.md` 根本不用 `#FFFFFF` 纯白做主纸面：`belief-card-deck` 用 `#cfcec6` 底衬 `#faf9f6` 温润象牙纸面（`border: 0` + 极细落影 `0 20px 42px -26px #24251b48`）；`claude.md` 用 `#FAF9F4` / `#F5F4ED` / `#F0EFED` 衬 `#FDFCFB` 浮层 + `#E8E6E3` 极轻暖边框。直接堆 `#FFFFFF` 纯白配重描边，屏幕就像一块强曝光塑料牌。
2. **书脊漏掉了 `deadwax-vinyl-shelf` 的三层真实受光算法**：
   - 真实书脊不是一个矩形色块，而是三层物理叠印：**① 横向织物/纸张各向异性噪点（`feTurbulence` `0.85 0.12` + `soft-light` 混合）** + **② 横向圆柱受光渐变（左 0% 亮缘 `#ffffff47` → 中部透底 → 右 86%–100% 圆柱背阴 `#00000061`）** + **③ 顶部 6% 磨损白边（`.dw-spine-wear`）与凹印文字阴刻（`text-shadow: 0 1px #0000002e`）**。缺了这三层，书再怎么加文字也像塑料尺。
3. **第 2 页把背景“糊成一片脏雾”**：
   - `belief-card-deck` 的聚焦展开不是拉黑全屏模态框，而是**底层微网格（`.bd-grid`）保持清晰，只让周围未选中的卡片各自柔焦虚化（退后感）**，被点中的卡靠 `perspective: 1600px` + `preserve-3d` 弹簧翻正并放大约 `1.84` 倍。
4. **普通文生图模型无法还原 CSS 光学合成**：
   - AI 生图可以定大构图，但画不出真实的 `backdrop-filter + mix-blend-mode: soft-light + 各向异性噪点 + 弹簧阻尼`。后续质感验收应直接用真实 HTML/CSS 在浏览器里运行查看，不再用文生图盲抽质感。

---

## 1. Anthropic 暖纸 + 黑胶纸面：基础色彩与纸感阶梯（Day / Night）

### 1.1 日间暖稿纸阶梯（融合 `claude.md` + `deadwax` + `belief-card-deck`）

| 语义令牌 | 色值 | 融合出处与实测作用 | 禁用提醒 |
| :--- | :--- | :--- | :--- |
| `--canvas-bg` | `#EFECE4` | 主画布 / 舞台底纸（兼顾 `claude.md` `#F5F4ED` 与 `deadwax` `#E4DED3`，比 `#F2EFE9` 更沉静压得住前景卡） | — |
| `--surface-paper` | `#FAF9F6` | 知识卡片、实体纸卡正面（直接取自 `belief-card-deck` `.bd-front` & `claude.md` `#FDFCFB`） | **全站正文卡面严禁使用 `#FFFFFF` 纯白** |
| `--surface-muted` | `#E4DED3` | 书架底座凹槽、折叠抽屉收起底、次级暖石文件夹底（取自 `deadwax` `--dw-paper`） | — |
| `--surface-overlay` | `#FAF9F4` | 浮岛、菜单底（配合磨砂 `blur(22px) saturate(1.5)`） | — |
| `--hairline` | `#E8E6E3` / `rgba(36, 37, 27, 0.08)` | 极轻物理纸边，衬托而不抢戏（取自 `claude.md`） | 禁写粗灰黑框 |
| `--ink` | `#1A1917` | 主标题、正文（比纯黑柔，对比度 >14:1） | — |
| `--ink-secondary` | `#5C5852` | 次级说明、手写问候基准（或 `#6A655D` 极细灰色墨水） | — |
| `--ink-tertiary` | `#8E887E` | 元信息、编号 `NO.01`（注意小字号与对比度保护，关键元信息保 `#5C5852`） | — |
| `--brand-vermilion` | `#783333` | **名词 / 静态资产**：归档书脊、朱红主题夹、`SKILL` 标记、已定主干左竖条、权限选中档 | 面上配 `#FAF9F6`（7.89+:1 ✓） |
| `--accent-orange` | `#C15F3C` / `#E8540F` | **动词 / 动态信号**：待审折角、聚焦指示点、盲区标记（日常温润文字可用 `claude.md` 赭橙 `#C15F3C` / `#A8430C`，高警示角标用 `#E8540F` 配黑字 `#0B0B0A`） | **橙底严禁白字** |

### 1.2 夜间黑曜石阶梯（融合 `claude.md` dark + `jhey.dev`）

| 语义令牌 | 色值 | 实测来源与用途 |
| :--- | :--- | :--- |
| `--canvas-bg` | `#0B0B0A` | 主暗底（极深黑曜石） |
| `--surface-paper` | `#171615` | 暗色卡片面（直接取自 `claude.md` `--color-bg-dark`） |
| `--surface-elevated` | `#1F1E1D` | 浮岛、堆叠叠层（取自 `claude.md` `--color-bg-secondary-dark`） |
| `--hairline` | `rgba(237, 234, 227, 0.12)` | 暗场下必须靠极细亮边把纸从黑底“切”出来 |
| `--ink` / `--ink-2` / `--ink-3` | `#EDEAE3` / `#B9B3A8` / `#9A958C` | 夜间正文维持 `16.39:1`，不靠降透明度糊成一团 |
| `--brand-vermilion-ink` | `#C0857F` | 夜间朱红只做面不做字，要读的朱红字必须用 `#C0857F`（`6.47:1` ✓） |
| `--tracing-paper-night` | `rgba(242, 239, 233, 0.055)` + `1px solid rgba(237, 234, 227, 0.14)` | 夜间半透硫酸描图纸提案质感 |

### 1.3 全局纸纹滤镜与背景网格（`deadwax` + `belief-card-deck` + `jhey.dev`）

1. **整页真实纸纤维噪点**（全局唯一透明层 `.stage-grain`，`pointer-events: none`）：
   - `opacity: 0.35; mix-blend-mode: multiply;`（夜间降至 `0.18` `soft-light`）
   - 内联 SVG 滤镜：`feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3"`。
2. **极淡建筑制图背景网格**（参考 `belief-card-deck` `.bd-grid` 与 `jhey.dev` `body:before`）：
   - 日间 `linear-gradient(rgba(119, 123, 110, 0.07) 1px, transparent 1px)` + 同理 `90deg`，格距 `3.125cqw`（`cqw`：容器宽度的百分之一）或 `40px`；
   - 外圈加径向/斜向渐隐遮罩：`mask-image: radial-gradient(ellipse at center, #000 20%, rgba(0,0,0,0.45) 95%)`，绝不在全屏画满硬邦邦的格子。

---

## 2. 四大核心组件真实质感参数清单（原站源码级移植）

> 说明：以下参数直接提取自对标原站源码，保留质感引擎，**仅替换色彩表为第 1 章芯火低饱和家族色**。

### 2.1 双层磨砂文件夹（移植自 `ui.byunie.com/docs/animations/glass-folder`）

- **去塑料感改造规则**：保留整套双层铰链折光物理，只把背层内部彩色波浪封面图替换为「温润纯色纸卡 + `2%` 细纹预览卡」。
- **实测物理参数**：
  - **前片磨砂**：`backdrop-filter: blur(22px) saturate(1.5)`（宿主窄栏内整屏磨砂限 `≤2` 层，防止掉帧）
  - **日间前片渐变底**：`linear-gradient(180deg, rgba(250,249,246,0.18), rgba(250,249,246,0.52) 42%, rgba(247,245,239,0.94))`（对应原 `.gf-tint` 梯度的暖纸改色版）
  - **夜间前片渐变底**：`linear-gradient(180deg, rgba(23,22,21,0.22), rgba(18,17,16,0.65) 46%, rgba(15,14,13,0.94))`
  - **随鼠标游走的玻璃内高光**：`.gf-spec` 使用 `radial-gradient(260px 200px at calc(50% + var(--px)*46%) calc(30% + var(--py)*40%), rgba(255,255,255,0.50), transparent 70%)`，`mix-blend-mode: soft-light; opacity: 0.9`（夜间 `screen; opacity: 0.16`），过渡 `.6s cubic-bezier(.2,.8,.2,1)`。
  - **玻璃边线与前片铰链动画**：SVG 前沿轮廓 `stroke-width: 2.4`；前片受 `perspective(760px) rotateX(var(--hinge))` 驱动——静置 `0deg`、悬停 `-11deg`、打开 `-24deg`（`transition: transform .8s cubic-bezier(.34, 1.36, .5, 1)`）。

### 2.2 向上 U 字弧卡片与渐缓虚化翻展（移植自 `belief-card-deck`）

- **结构改编**：原站 5 张卡片沿拱形向下垂（`+y`），根据用户需求改写为**开口向上的 U 字形微笑弧（`◡`）**：两翼卡片上抬（`-y` 与外旋 `±15°/±30°`），正中卡平稳落于 U 弧最底端与下方搜索条、书脊自然呼应。
- **实测材质与翻展参数**：
  - **双面卡纸面**：`#faf9f6`（日间） / `#1f1e1d`（夜间），`border: 0`（不画死黑边框），`backface-visibility: hidden`（隐藏背面防翻转闪烁），`perspective: 1600px`，`transform-style: preserve-3d`。
  - **落地柔影**：`box-shadow: 0 20px 42px -26px rgba(36, 37, 27, 0.28)`。
  - **封面印刻**：去掉原站像素艺术涂鸦，改为 `0.5px` 极细内压印线 + `11px` 等宽编号 `NO.01` + 大号清晰中文题名（行高 `1.15`、字距克制收紧 `-0.02em`）。
  - **单击渐缓翻展与背景虚化**：
    - 卡片从平直安静态（约 `195×272px`, `border-radius: 8px`）以弹簧阻尼**渐缓、慢慢翻正并等比放大约 `1.84` 倍**（至约 `358×502px`, `border-radius: 13.3px`），同时平稳 `rotateY` 翻面或展现三段详情（`解决什么 / 怎么做 / 适用边界`）。
    - **关键质感差别**：背景里的**微点/细网格底纹保持清晰**，只给底层未选中的 U 弧卡片与书脊各自加上渐进 `filter: blur(...)` 柔焦退后，保持空气感不发脏。
  - **双击直进第 3 页思考画布**：复用第 2 页统一状态 `{ folderId, activeCardId, cardViewMode: 'arc' | 'expanded' }`，双击（防单击吞并）校验本地 `.canvas` 存在后切入画布。

### 2.3 真实圆柱纸布书脊架与堆叠（移植自 `deadwax-vinyl-shelf`）

- **完整保留原站立体光影三件套（绝不退回扁平塑料条）**：
  1. **各向异性织物/纸纤维层（`.spine:before`）**：`background-size: 160px 160px`，内联 SVG `feTurbulence(baseFrequency="0.85 0.12", numOctaves="3", seed="4")`，`mix-blend-mode: soft-light; opacity: 0.8`（产生竖向布脊纹理）。
  2. **圆柱体横向受光层（`.spine:after`）**：
     ```css
     background:
       linear-gradient(90deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.07) 9%, transparent 22%, transparent 62%, rgba(0,0,0,0.16) 86%, rgba(0,0,0,0.38)),
       linear-gradient(rgba(255,255,255,0.22), transparent 1.4%, transparent 80%, rgba(0,0,0,0.18));
     ```
  3. **顶部 6% 书脊磨损高光 + 阴刻文字 + 实体横梁搁板**：
     - `.spine-wear`：`height: 6%; background: linear-gradient(rgba(255,255,255,0.18), transparent)`
     - 竖排中文书名：`writing-mode: vertical-rl; text-shadow: 0 1px rgba(0,0,0,0.18)`
     - 书架木石搁板（`.shelf-plank`）：日间温润实木/浅石渐变，夜间深炭实木渐变（`linear-gradient(#32312c, #151412 70%, #0c0c0b)` + `inset 0 1px rgba(255,255,255,0.14)` + `0 14px 26px -12px rgba(0,0,0,0.75)`）。
- **低饱和家族色映射（替换原站高饱和彩虹色）**：
  - 书脊主体色轮流落在 **暖米白 `#EAE4D7` / 浅亚麻灰 `#D8D1C5` / 烟熏深炭 `#2B2A27` / 归档朱红 `#783333`** 四阶里，每条加 `4px` 顶部装订色标（正式归档用 `#783333` 朱红，待补边界用暖灰）。
- **悬停、堆砌与双向联动**：
  - 悬停单本书脊沿 `cubic-bezier(.2,.8,.2,1)` 轻抬 `10px`；点击与上方 U 弧双向锁定同步。
  - 原站提供 **`Shelf`（竖排书架）** 与 **`Pile`（横向平叠堆砌）** 切换；V1 先落直觉最清晰的 `Shelf`（竖排联动）+ 卡片抽出质感，`Pile` 平叠作为 V1.5 扩展槽预留。

### 2.4 手写签名、白边贴纸与动效体系（移植自 `jhey.dev` & `emil-design-eng`）

1. **手写签名与玄关排版**（`jhey.dev` `.sig` + `byunie` 灰色细笔）：
   - 问候不用重黑或粗毛笔，采用浅灰炭墨 `#5C5852` 细笔手写质感；签名 SVG 走 `pathLength="1"` + `stroke-dasharray / stroke-dashoffset` 轻量描出动画（`base-delay` 按顺序自然写完，支持点击重签或键盘兜底）。
2. **白边模切实体贴纸**（`jhey.dev/prototypes/2025/sticker-book` 一手参数）：
   - 11 步 SVG `<filter>` 真实还原：**`feMorphology(radius: 5)` + `#ffffff`（日间可用 `#FAF9F6`）扩边做成实打实的模切白边** → `feTurbulence(turbulence, baseFrequency: 0.40, octaves: 4)` → `feSpecularLighting(surfaceScale: 8.0, specularConstant: 6.0, specularExponent: 65.0)` 配鼠标跟踪点光源 `fePointLight(z: 65)` → `feDropShadow(dx: 1, dy: 3, stdDeviation: 3.0, opacity: 0.75)`。
   - V1 先落地静态清晰白边模切 + `feDropShadow` 纸影，V1.5 一键开启鼠标光泽追光（无需改贴纸素材）。
3. **微交互曲线铁律（来自 `emil-design-eng` & `jhey.dev`）**：
   - 全局默认退出/展开缓动：`--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`，常用反馈控制 `100–250ms`；抽屉/翻页阻尼可用 `cubic-bezier(0.32, 0.72, 0, 1)` 或 `cubic-bezier(.2, .8, .2, 1)`；
   - **禁止**：所有弹出菜单与卡片禁止用 `ease-in`（开头拖沓像卡顿）、禁止从 `scale(0)` 突兀炸出来（真实物理从 `scale(0.95); opacity: 0` 展开）、键盘快捷键和频繁切换**绝不加延迟动画**；
   - 主题切换保留 `jhey` 实测参考：`radix-style-theme-switch` 斜切多边形 `document.startViewTransition` 擦屏（V1）与 `light-bulb-toggle` / 弯弓回弹物理插槽（V1.5）。

---

## 3. 原站一手实证参考图索引（用于开发期间逐像素校对）

| 组件对标 | 本机可查一手参考截图 |
| :--- | :--- |
| 卡片弧面 & 底层网格清晰 + 单卡翻出虚化 | [belief-resting.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/c7105456-9739-402c-81f9-dcee26b48558/browser_sandbox/screenshots/step_9_shot_1_belief-full-resting.png) / [belief-flipped.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/c7105456-9739-402c-81f9-dcee26b48558/browser_sandbox/screenshots/step_11_shot_1_belief-full-flipped-settled.png) |
| 真实圆柱书脊光影 & 横叠堆砌 (`Pile`) | [vinyl-hover.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/c7105456-9739-402c-81f9-dcee26b48558/browser_sandbox/screenshots/step_20_shot_1_vinyl-shelf-hover.png) / [vinyl-pile.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/c7105456-9739-402c-81f9-dcee26b48558/browser_sandbox/screenshots/step_20_shot_3_vinyl-pile.png) |
| 双层磨砂玻璃文件夹与内高光 | [glass-folder.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/c7105456-9739-402c-81f9-dcee26b48558/browser_sandbox/screenshots/step_28_shot_1_glass-folder-myfiles-open.png) |
| 玻璃搜索默认安静态 | [glass-search.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/c7105456-9739-402c-81f9-dcee26b48558/browser_sandbox/screenshots/step_32_shot_1_glass-search-resting.png) |
| Jhey 首页签名 + 贴纸白边模切光泽 | [jhey-home.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/164399dc-4628-463a-b0db-01447145c8e7/browser_sandbox/screenshots/step_7.png) / [sticker-book.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/164399dc-4628-463a-b0db-01447145c8e7/browser_sandbox/screenshots/step_26.png) / [holo-peel.png](file:///C:/Users/ASUS/.gemini/antigravity/brain/164399dc-4628-463a-b0db-01447145c8e7/browser_sandbox/screenshots/step_37_shot_1_peel_webgl.png) |

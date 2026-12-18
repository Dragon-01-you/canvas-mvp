# 建筑师思维稿桌（Canvas MVP）从 0 到 1 用户全路径蓝图与高定制设计规范

> **文档地位**：单一真相源设计蓝图（取代早期 `v1-page-and-panel-map.md` 与上一版按页切块的地图），作为后续视觉生图、`/to-spec`、`/to-tickets` 及最终 `L5`（全链路端到端）按顺序走查验收的唯一基准。
> **核心定位**：面向想靠本地 AI 解决高价值真实问题、并在过程中**真正学会**的专科生与非技术新手——明确反对「AI 全包代做、任务做完人却空手而归」。软件只锁死底座协议与保护边界，**表达风格、画布排布与固化方法（Skill）全部交回给用户自己越用越顺手**。

### 0.0 已拍板增补：目标导向原则、V1a/V1b 路线与第 2 页向上 U 弧统一接口契约

1. **目标导向铁律**：画布各阶段退出只看「客观目标 / 验真结果是否达成」，绝不以画了多少张卡或填满几个框为准；默认废除六分区母版，起手 1 张问题锚点卡，采用 `01-canvas-orchestration-deep-research.md` 的 5 原语 + 前沿决策树 + 折叠不删 + 服务端 5 卡 / 120 字硬预算。
2. **两步走工程路线**：
   - **`V1a`**：先跑通第 3 页核心画布引擎（`@xyflow/react` + 锚点卡起手 + `meta v2` 6 核心字段 + `canvas_state` / `apply_layout_ops` + 半折抽屉 + 原地描图纸）；
   - **`V1b`**：再套上第 1 页玄关（含 `SKILL` 文件夹）与第 2 页藏书页基础版 + 手写 3 字段归档；高保真书本纹理与 3D 效果放进 `V1.5` 插槽。
3. **第 2 页「向上 U 字弧（`◡`）」与三入口防断链统一接口契约**：
   - **视觉构型**：上层卡片排成**开口向上的 U 字形微笑弧（`◡`）**（左右两侧卡片微微上扬、中心卡片低沉舒展在 U 弧底部），直接承接并呼应下方无橙静态搜索框与实体书架书脊；搜索框默认态不加任何橙色字/橙色底/橙色边框。
   - **单一状态真源**：`{ folderId, activeCardId, cardViewMode: 'arc' | 'expanded' }`，搜索、书架、U 弧三处只读写同一个 `activeCardId`，彻底杜绝状态不同步与跳转断链。
   - **5 个防断链接口**：
     - `jumpToCardFromSearch(cardId)`：搜完点命中结果 → 同步高亮对应书脊并直接进入 `expanded` 卡片展现态；
     - `selectCardFromShelf(bookId)`：点下方书脊 → 书脊抬起，上方 U 弧同步滑到对应卡片；再点进入 `expanded`；
     - `clickArcCard(cardId)`：单击卡片 → 背景柔和虚化（`backdrop blur`），卡片以**渐缓、慢慢翻页的阻尼质感**从平直缓缓放大居中呈现知识卡片三段全貌；
     - `dismissExpandedCard()`：点模糊背景或按 `Esc` → 平缓退回向上 U 弧安静态；
     - `openCanvasFromCard(cardId)`：**双击卡片直接跳转进入第 3 页思考画布**（放大卡底部保留显式「展开画布 ↗」兜底，跳转前校验 `.canvas` 文件存在性，单击/双击事件互不吞没）。

---

## 0. 品牌、双模色彩与 WCAG 对比度红线

> 术语速解：`WCAG`（网页无障碍对比度标准，正文最低需达 `4.5:1`，图形与大号粗体最低需达 `3:1`）。

### 0.1 一句判据：朱红是名词，焦橙是动词
- **朱红 `#783333`（静态资产侧）**：用户没做任何操作时它也应该存在（资产文件夹本体、`SKILL` 技能包标记、已归档知识卡书脊色条、三档权限当前档）。
- **焦橙 `#E8540F`（动态信号侧）**：只有用户此刻必须看它、动它时才亮起（文件夹点开扩散环、待审数字角标、提案默认折角、盲区圆点、搜索聚焦环）。
- **`XH` 品牌标识**：严格保持纯黑 / 反白（`32px` 完整版保留中心留隙，`16px` 用精简版），不染朱红或焦橙。

### 0.2 双模色值令牌与对比度硬规

| 层级 | 令牌名 | 日间（暖稿纸） | 夜间（黑曜石） | 用途 | 对比度硬规 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 基底 | `--bg` | `#F2EFE9` | `#0B0B0A` | 页面底与画布底 | — |
| 纸面 | `--card` | `#FFFFFF` | `#171716` | 实体卡片、浮岛、预览卡 | — |
| 主文 | `--ink` | `#1A1917` | `#EDEAE3` | 标题、正文、手写问候 | 日 `15.31:1` / 夜 `16.39:1` ✓ |
| 次文 | `--ink-2` | `#5C5852` | `#B9B3A8` | 次级说明、祝福语、计数 | 日 `6.16:1` / 夜 `9.45:1` ✓ |
| 元信息 | `--ink-3` | `#5C5852` | `#9A958C` | 已存本地、时间码、页脚（11px） | 夜 `6.02:1` ✓（禁再压暗） |
| 细线 | `--line` | `rgba(26,25,23,.10)` | `rgba(237,234,227,.12)` | 1px 分隔与卡片边缘 | — |
| 朱红字 | `--brand-ink` | `#783333` | `#C0857F` | 品牌文字、书脊编号、权限选中字 | **夜间朱红 `#783333` 在黑底仅 `2.18:1`，严禁做字；必用 `#C0857F`（`6.47:1`）** |
| 朱红面 | `--brand-fill` | `#783333` | `#783333` + 1px `rgba(237,234,227,.14)` | 文件夹面、归档书脊条、4px 竖标 | 面上配 `#F2EFE9` 米白字（`7.89:1`）✓ |
| 朱红浅底 | `--brand-tint` | `rgba(120,51,51,.08)` | `rgba(192,133,127,.12)` | 搜索命中词高亮、轻选中态 | — |
| 焦橙字 | `--focus-ink` | `#A8430C` | `#E8540F` | 必须读清的橙色小字（如「待审」） | **日间 `#E8540F` 仅 `3.21:1`，小字必用 `#A8430C`（`5.27:1`）** |
| 焦橙实色 | `--focus-fill` | `#E8540F` | `#E8540F` | 待审角标底、滑块、进度 | **橙底只配纯黑字 `#0B0B0A`（`5.35:1`），严禁橙底白字（`3.68:1` 必糊）** |
| 焦橙线/点 | `--focus-line` | `#E8540F` | `#E8540F` | 2px 焦点环、描图纸折角、盲区点 | 图形最低 `3:1`，日/夜均达标 ✓ |

### 0.3 同屏视觉预算与渲染上限
- **同屏强调色限额**：橙实色 ≤ 1 处/屏；橙小点/虚线（≤8px）≤ 2 处；朱红总面积 ≤ 屏面积 12%；朱红与焦橙之间间隔 ≥ `24px` 或隔 1 条 `--line` 细线（防止贴边产生脏红观感）。
- **冲突让位顺序**：`焦点(橙) > 待审(橙) > 品牌(朱红)`。冲突时把朱红从实底降为 1px 描边。
- **磨砂（`backdrop-filter`）叠层上限**：同屏最多 2 层磨砂，`blur <= 14px`，防止在 480px 窄栏掉帧或把朱红洗成灰粉。

---

## 一、从 0 到 1 用户全路径地图与全分叉树（端到端主线）

> **阅读方式**：顺着用户从「打开软件（0）」到「解决问题并把个人方法存进文件夹复利复用（1）」的真实时间线推进。每个节点标出所有合法入口、操作分叉与异常出口。

```mermaid
flowchart TD
    S(["0. 启动进入工作室"]) --> E1{"首次打开 / 无本地配置?"}
    E1 -- "是" --> OB["首次引导: 切中/EN -> 手写签名 / 键盘输入 / 跳过"]
    E1 -- "否" --> VP{"视口宽度与打开方式"}
    OB --> H["第1页 · 玄关: 左下手写名片 + 右侧主题/技能文件夹"]
    VP -- "桌面宽屏 >=1024px" --> H
    VP -- "宿主窄栏 480px" --> C["第3页 · 稿桌精简模式 (浮层切卡)"]
    VP -- "外部直开 .canvas 文件" --> FC{"文件存在?"}
    FC -- "是" --> C
    FC -- "否" --> H

    H --> HF{"玄关分叉操作"}
    HF -- "搜索文件夹 / >6页翻页 / +新建 / ...菜单" --> H
    HF -- "点开普通思考主题文件夹" --> L["第2页 · 藏书架: 弧线卡 + 玻璃搜索 + 自适应书脊"]
    HF -- "点开 SKILL 资产文件夹" --> LS["第2页 · 藏书架 (技能视角: 放模板与个人 Skill)"]

    L --> LF{"藏书页分叉操作"}
    LS --> LF
    LF -- "空文件夹 / 点+新建" --> NB{"选起手排布"}
    NB -- "空白稿桌" --> C
    NB -- "套用已固化排布模板/Skill" --> C
    LF -- "点书脊 -> FLIP等比抽出 3:4 预览" --> PV{"预览3分叉"}
    PV -- "Esc / 点空白插回书脊" --> L
    PV -- "预览内直补3段边界 -> 归档" --> L
    PV -- "展开内层思考画布" --> C

    C --> CF{"稿桌加工与协同"}
    CF -- "自主加工: 建卡 / 中文IME / 拖入图音视频 / 锁卡" --> C
    CF -- "选卡问 AI (触发祖先聚光灯)" --> PM{"当前三档权限"}
    PM -- "开放" --> AP["空白区直落可一键撤销"] --> C
    PM -- "智能保护 / 逐步拦截" --> PR["卡片原地贴出提案批注浮层"]
    PR --> PA{"提案审批 3 分叉"}
    PA -- "印入 (0.4s 转朱红落盘)" --> C
    PA -- "掀开 (原卡丝毫不动)" --> C
    PA -- "微调形式并固化为此后批注风格" --> SK["写入本地个人方法/Skill"] --> C
    CF -- "双轨验真: 理论复述盲区 / 实操带回真实截图比对" --> C
    CF -- "外部改过文件(mtime冲突) / 纯离线兜底" --> C

    C --> END{"收口去向"}
    END -- "暂存离开 (AI拟标题占位 / 标待手写)" --> L
    END -- "本人手写 解决什么/怎么做/边界 -> 正式归档" --> AR["书脊染 4px 朱红条 -> 归入知识资产"]
    END -- "一键存当前画布排布 / 流程为个人 Skill" --> SK2["1. 存进本地 SKILL 文件夹 -> 供第2/3页与外部AI复利复用"]
```

### 按时间顺序推进的验收分叉表（`Phase 0 → Phase 4`）

#### Phase 0：进门 4 条入口分叉
- [ ] **P0-1 首次引导页（Onboarding）**：单屏右上角切换 `中文 / EN`，中央手写板签名；提供 3 条完结出口——`手写签名提交`、`1 键换键盘输入姓名`、`先跳过直接进`，写入本地 `{ name, lang, avatar?, strokes? }` 后落入玄关。
- [ ] **P0-2 老用户桌面宽屏打开（`≥1024px`）**：跳过引导，直入第 1 页玄关。
- [ ] **P0-3 宿主窄栏打开（如 Antigravity 右侧 `480px` 面板）**：跳过大视口玄关/藏书页，直进第 3 页思考画布精简模式，由紧凑浮层清单负责切卡与挑文件夹。
- [ ] **P0-4 外部直接打开本地 `.canvas` 文件 / 深链接**：校验路径存在 → 直进对应第 3 页画布并自动挂载父文件夹上下文；若文件不存在或被删，弹窗明确报错并提供「返回玄关」按钮。

#### Phase 1：第 1 页玄关——挑主题、找文件夹、进个人技能包
- [ ] **P1-1 空库引导**：工作区为 0 个文件夹时，右侧主区显示 1 枚柔和虚线新建引导卡。
- [ ] **P1-2 目录搜索分叉**：搜索条仅匹配文件夹名与文件夹简介；命中即时过滤，0 命中显示「清空」与「直接按此名新建文件夹」。
- [ ] **P1-3 超过 6 个文件夹翻页**：单页封顶 6 个文件夹（绝不出现纵向滚动条），`>6` 时底部显 `4px` 页码点，边缘悬停显淡箭头，支持触控板轻扫与方向键翻页。
- [ ] **P1-4 文件夹操作分叉**：
  - 合上态单击 → 240ms 焦橙外环脉冲 → 进入第 2 页藏书架（普通文件夹 vs 带 `SKILL` 微标的「我的方法与技能」文件夹共用同一套打开逻辑，不造第 4 页）。
  - 右下 `+` 键 → 在当前分类新建一张思考画布或新建子项。
  - `•••` 菜单 → 展开「重命名 / 换 4 档家族主题色（纸白·暖灰·炭黑·朱红）/ 归档（二次确认）」，不做无确认硬删。
- [ ] **P1-5 左下个人名片区**：展示手写 `嗨，[签名]` + 1 行祝福 + 可选极简小头像槽位 + `32px` 纯黑/反白 `XH` 标识 + 描边平台图标 + 静态贴纸；点击签名可重写/改键盘名，点击贴纸可换图。

#### Phase 2：第 2 页藏书页——挑旧卡、读固化 Skill、套模板开新纸
- [ ] **P2-1 空文件夹分叉**：无卡片时不展示残缺弧线骨架，中央直接给出「新建思考画布」。
- [ ] **P2-2 三层检索与浏览**：上层弧线扇形卡横滑吸附（少于 3 张居中排布，无像素噪点）→ 中层玻璃搜索同时匹配标题/正文/标签（命中词以淡朱红高亮）→ 下层按 `cqw`（容器宽度的百分之一）自适应 `6` 档渲染书脊（`<480px` 切干净单行列表；已归档卡片带 `4px` 朱红条）。
- [ ] **P2-3 点击书脊 `FLIP`（先记起止位置再补等比动画的手法）抽出 3:4 预览后 3 分叉**：
  1. 点击「展开画布 ↗」→ `View Transitions` 无缝推入第 3 页。
  2. 直接在预览面板内补写/修订「解决什么 / 怎么做 / 适用边界」并完成正式归档。
  3. 点空白或按 `Esc` 等比平滑插回书脊架。
- [ ] **P2-4 新建起手 2 分叉**（点末位虚线空脊或 `+`）：可选「空白稿桌从头梳理」，或从本地「我的方法与技能」文件夹选用一套自己固化的**默认排布模板**开局。

#### Phase 3：第 3 页思考稿桌——加工、AI 协同、验真与异常兜底
- [ ] **P3-1 80% 基础画布自主加工**：缩放平移（`480px` 窄栏全览不裁边）、底纹切换、双击建卡、高度跟字走的分组框、远景保留 `≥11px` 的连线词、画笔圈注、中文 `IME`（输入法合成状态）原地编辑不吞字、拖入/粘贴图音视频与 Markdown 自动分化为 6 类材质卡片、完整撤销重做。
- [ ] **P3-2 问 AI 与三档写入权分叉**：选中卡片问 AI → 触发**祖先聚光灯**（锚点 + 上游路径 + 本卡 100%，其余卡褪暗至 `25%`）→ 按右上三档开关分叉：
  - `开放`：空白区直落新卡，提供一键批量撤销；
  - `智能保护`（默认）：人手写卡与锁卡物理禁碰，改旧卡弹出原地提案浮层；
  - `逐步拦截`：全部 AI 改动必先审批。
- [ ] **P3-3 提案批注 3 分叉 + 用户自定义风格**：在卡片原地浮出提案批注层（默认使用轻量半透硫酸描图纸），用户可选：**① 印入**（`0.4s` 转朱红实线落盘）、**② 掀开**（原卡不动）、**③ 改写形式并固化为个人批注风格**（嫌半透或当前模板不好，可调换外观/结构并存为个人默认）。
- [ ] **P3-4 反代做双轨验真零件（按需落成画布节点，不占固定顶栏）**：超过两周的大目标折叠后续阶段为单行路标卡；理论卡支持先猜后揭 + 脱稿复述盲区标记；实操卡引导离桌真跑并将截图/日志拖回画布与事前预测并排比对；父卡变动时下游亮起「上游已变更」提醒。
- [ ] **P3-5 运行时异常与边界分支**：
  - 外部文件冲突：通过修改时间（`mtime`）感知 Obsidian 等外部修改，绝不静默覆盖，浮岛提示「重载 / 保留当前」；
  - 纯离线断网态：本地建卡、媒资拖入、书脊归档 100% 正常，仅 AI 追问柔和提示离线；
  - 损坏或缺失 `.canvas.meta.json`：回退标准 `.canvas` 节点保底渲染，不白屏丢字；
  - 超长无空格折行、100 节点缩放远景降噪、`480px` 窄栏零遮挡、连点幂等。

#### Phase 4：收口成资产与 Skill 复利沉淀（走到 1）
- [ ] **P4-1 暂存退出**：问题未做完可先回藏书页，AI 允许帮忙拟暂存标题占位并标记「待手写边界」。
- [ ] **P4-2 正式归档成双层知识卡**：必须由本人手写「解决什么 / 怎么做 / 适用边界」三句话（系统拦截 AI 一键代填过关），写盘后书脊永久染上 `4px` 朱红条。
- [ ] **P4-3 一键固化排布模板与个人 Skill**：用户在画布上调出一套顺手的排布结构、或跑通一套好用的 AI 提问与批注规程后，可点击「存为个人方法 / Skill」→ 自动生成标准 `.skill.md` + `*.layout.json` 落进第 1 页的「我的方法与技能」文件夹，下一次新建或外部 AI 通过开放接口读取时直接复利调用。

> **全局横切动作（Phase 0–4 任意点随时可用）**：全站昼夜主题切换（3 页同步换色）、双语切换（不改用户正文）、右下角 `+` 十字快捷跳转键、`Esc` 逐层退回。

---

## 二、弹出与展开交互三态设计规范（合上 → 悬停 → 展开详态）

> 专门解决「没点开长什么样、悬停有什么提示、点开如何展开看全细节、怎么顺手收起」五处最易写糊的交互细节。

| 部件 | ① 未点开 / 合上态（安静） | ② 悬停 / 准备态（克制预示） | ③ 点开 / 展开详细态（信息完整） | ④ 收回方式与 V1 / V1.5 分界 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 双层磨砂文件夹**（第 1 页） | 4:3 双层磨砂卡片（背层偏移 `6px,6px`），仅显 1 行标题、`N 张卡` 计数与右下小 `+` / `•••`；若为技能资产包，左上贴极简 `SKILL` 等宽徽标 | 整卡柔和上浮 `2px`，阴影微沉，提示可点 | ① 单击本体：触发 `240ms` `2px` 焦橙外环脉冲，随后整卡推入第 2 页藏书详细列表；<br>② 点 `•••`：**原地轻量浮出** 3 项操作清单（重命名 / 换 4 档色 / 二次确认归档），不跳弹窗 | 点空白 / `Esc` 收起 `•••` 菜单；V1 用顺滑推入列表，V1.5 插槽 `folder.render:'fan'` 扩展扇形文件预展 |
| **2. 右下角 `+` 十字快捷跳转键**（全站常驻） | 右下角 `44×44` 极简磨砂圆钮，居中十字线条（占用画面几乎为零） | 边框微亮、十字符号轻微呼吸（无循环闪动） | 点击 `+` 顺时针旋转 `45°` 变 `×`，向上平滑展开 **4 张带副标题的圆角详细卡**：<br>• `回玄关`（全部主题与技能包）<br>• `当前藏书架`（搜索与抽卡）<br>• `新建思考画布`（空白 / 套个人模板）<br>• `工作室设置`（昼夜 / 语言 / 批注风格 / 指南） | 再点 `×`、点空白或按 `Esc` 收回；结构锁死 `portal > surface > list > item` + `data-state`，V1 淡入上浮 160ms，V1.5 升级错峰翻入/黏球 |
| **3. 黑胶唱片书脊架**（第 2 页） | 垂直竖排书脊，仅露 `4px` 色条（归档为朱红）、12 字内竖排标题、两位等宽编号、实心/空心状态点 | 选中书脊轻微上浮 `6px` 示意可抽出，不弹文字遮邻近脊 | 单击走 `FLIP` 从书脊位置等比放大出 **3:4 双层知识卡片正面详态**：完整标题、标签、「解决什么 / 怎么做 / 适用边界」正文、直接补写输入框、及底部「展开画布 ↗」与「保存边界」按钮；其余书脊同步外推 `6px` 并退隐至 `50%` 透明 | 点卡外空白、右上关闭或 `Esc` 等比插回书脊并归还键盘焦点 |
| **4. AI 提案批注浮层**（第 3 页） | 当权限为待审但用户未点开该卡时：卡片右上只挂 1 枚克制的 **焦橙小折角 / 微标签（`AI 建议`）**，不遮挡原文 | 悬停显示 1 行摘要说明（如「建议补足父级定位约束」） | 点开后（或新提案触发集中查看时）直接在原卡位置覆上可展开批注层（默认硫酸描图纸，支持换成用户固化的样式）：完整列出 **原文删除线 vs 建议新增**、关键追问理由，以及底部 3 个按钮：**`印入` / `掀开` / `调整此类样式`** | 点「掀开」或按 `Esc` 合回静默态；点「印入」`0.4s` 橙虚线转朱红实线融进原卡 |
| **5. 音频磁带卡 & 折叠路标卡**（第 3 页） | 音频呈 `56px` 高横向极简扁条（播/停 + 波形 + 时长）；超两周后续阶段呈单行灰阶折叠路标卡 | 音频显倍速；路标卡微亮右箭头 | 音频展开下方 `1` 行至多行可复制转写文字摘要；路标卡点击向下展开当前阶段对应的轻量模板骨架或子节点清单 | 再次点击开关按钮即刻折叠回极简态 |

---

## 三、硬外壳 vs 软主权：高定制化与个人 Skill 固化方案

> **产品哲学**：UI 的**安全性、读写边界、对比度红线与防代做校验**是软件的硬外壳，绝不让 AI 或杂乱选项破坏；而**AI 怎么对你输出批注、你喜欢什么样的思考画布排布、你总结出哪几套顺手方法（Skill）**，主动权 100% 交还给人，用一次就沉淀一套，越用越强。

### 3.1 改不动（硬外壳底线） vs 随便改且可固化（用户软主权）

| 归属 | 固定不变的硬外壳（保下限、护资产） | 可改、可固化、可复利的软主权（提上限、越用越顺手） |
| :--- | :--- | :--- |
| **视觉与架构** | 三页空间骨架构图（玄关/藏书/稿桌）、双模 `WCAG` 对比度红线、磨砂 `<=2` 层防卡顿规矩、品牌 `XH` 标识 | 昼夜主题配色偏好、左下角手写签名 / 头像 / 贴纸、工作区封面语言（`中文 / EN`） |
| **AI 协同安全** | 三档权限开关、物理锁卡禁写、`mtime` 外部修改防覆盖、标准 `.canvas` + `.meta.json` 双轨落盘 | **AI 提案批注外观与模板**：默认用半透硫酸描图纸，嫌不好看或不顺手时，用户可在「自定义批注样式」里改框体透明度、对比排布（并排对照 / 行内修订 / 追问气泡）、甚至微调批注引导词并「固化为我的默认批注法」 |
| **思考工作流** | 反代做双轨验真门槛、正式归档必须由本人手写 3 字段 | **默认画布排布骨架与个人 Skill**：软件附带一套克制好用的默认起手排布；用户整理出顺手的节点排布（例如「排错 4 栏阵」「选题拆解 3 步架」）或调教出一套好用的 AI 拆解规程后，可一键保存固化，下次直接套用 |

### 3.2 个人资产与 Skill 固化保存：直接用第 1 页文件夹，**不做第 4 页个人主页**

1. **为什么不做独立的第 4 页个人主页**：
   - 第 1 页玄关左下角本身就是个人名片（手写 `嗨，[名字]` + 祝福语 + 品牌 `XH` 标识 + 平台链接 + 贴纸 + 预留可选小头像）。
   - 如果再另建一个独立“个人主页”，用户要多记一层导航，里面放的依然是「卡片和文件夹」，纯属冗余工程量。
2. **用第 1 页「技能与方法文件夹」承接全部个人 Skill 与模板**：
   - 在玄关文件夹列表里，支持将某个文件夹设为特殊类型（`kind: "skill-pack"`，默认带 1 个朱红 `#783333`「我的方法与技能」文件夹），外观与普通磨砂文件夹统一，仅右上角印一枚极简等宽微标 `SKILL`。
   - **如何保存与复用（本地开放存储结构）**：
     - 点进该文件夹，依然用同一套第 2 页藏书架浏览，抽出来的不是普通问题卡，而是**可复用知识卡片 / 排布模板卡 / 提案批注预设卡**。
     - 每次用户在画布上点「固化为我的 Skill / 模板」，实际往本地对应工作区文件夹写入两个通用标准文件：
       1. `<skill-name>.skill.md`（纯文本标准 Markdown 规程：触发场景、AI 该遵循的提问与批注写法、防代做检查项）；
       2. `<skill-name>.layout.json`（画布节点/分组排布骨架坐标与预设，不含旧画布垃圾杂物）。
   - **开放复利效果**：人可以在第 3 页画布里直接打开并修改自己的 Skill（边用边迭代），也可以一键同步到任意本地 AI 代理通过开放 `MCP`（模型上下文开放协议）读取执行；**不锁定格式，换台电脑把文件夹拷走照样生效**。

> **唯一数据防混提醒（施工期须遵守）**：普通文件夹内默认按问题建 `.canvas` 卡片；`kind: "skill-pack"` 文件夹内多放 `.skill.md` 与 `.layout.json`，两者共用文件夹外壳与第 2 页检索界面，只在进入新建/导出动作时区分「存为知识卡」还是「存为可复用 Skill」，逻辑干净无重复造页成本。

---

## 四、第 3 页画布字体排版、6 类媒体卡片与全局切换巧思

### 4.1 字体栈与 4 级排版层级（克制的编辑部稿纸感）
- **中英混排正文/标题**：`"PingFang SC", "HarmonyOS Sans SC", "Source Han Sans SC", "Microsoft YaHei UI", "Inter", -apple-system, sans-serif`
- **编号、代码、时间戳、元信息**：`"JetBrains Mono", "Cascadia Mono", ui-monospace, monospace`
- **手写体**：严格限定仅用于第 1 页玄关「嗨，[签名]」问候，**第 3 页画布正文禁用**，保证思考阅读不累眼。

| 层级 | 字号 / 字重 | 行高 | 用途与细节规则 |
| :--- | :--- | :--- | :--- |
| **1. 无框分区大标题** | `28–32px` / `700` | `1.25` | 直接印在稿纸上（无外框），上方配 `11px` 等宽编号与 `--ink-2` 一行副题 |
| **2. 卡片主标题** | `16–18px` / `600` | `1.35` | 占满卡片顶部宽度，不配多余小图标花边 |
| **3. 正文内容** | `14–15px` / `400` | `1.70–1.75` | 单卡建议宽度 `320–380px`，高度紧贴最后一行文字；夜间严格 `#EDEAE3`（`16.39:1`） |
| **4. 静默元信息** | `11–12px` 等宽 / `400` | `1.40` | 字数、来源文件名、时间戳用 `--ink-3`；底脚字数平时隐藏，悬停或选中才显现 |

### 4.2 六类内容与媒体卡片差异化极简规范

| 媒体 / 内容类型 | 物理隐喻与外观形态 | 核心克制细节与交互 |
| :--- | :--- | :--- |
| **① 文本 / 思考笔记卡** | **实体索引纸卡**：`--card` 实底 + `1px --line` 细边 + 微阴影 | 高度跟字走；锁定仅右上露 `12px` 微锁标；人手写主资产，AI 禁改 |
| **② 图片 / 实操证据截图卡** | **无白壳实拍件**：去掉外层大白框和假标题栏，图即主体，仅带 `1px` 光学边 | 底部留 `1` 行 `11px` 等宽来源注脚；支持 AI 用 `1px` 焦橙细引线指图内局部 |
| **③ 短视频 / 实操示范卡** | **静默 16:9 放映帧**：中性轻帧框住画面，居中半透细线播放键 | 默认静止不自动播；底部一条 `2px` 朱红进度细轨 + 右下等宽时长；悬停显静音与倍速 |
| **④ 音频 / 语音备忘卡** | **横向扁平磁带纸条**（高 `56–64px`，一眼区别方块卡片） | 左播放键｜中静态极细波形（已播切朱红）｜右等宽时长；下方可折叠 `1` 行文字转写摘要 |
| **⑤ 原理图解（SVG 矢量图）/ 网页微件卡** | **透明稿纸精密蓝图**：无白底框，纯黑（夜间米白）矢量线条直接画在点阵上 | 整图**只用焦橙或朱红标 1 个因果重点**；网页微件平时静止封面，点击再交互（V1 写规格前需 1 小时宿主沙盒验证） |
| **⑥ AI 提案 / 盲区批注卡（默认描图纸，可自定义固化）** | 默认 **半透硫酸描图纸**（日 `rgba(255,255,255,.92)` / 夜 `rgba(242,239,233,.055)` + `1px` 焦橙虚线 + `14×14` 折角） | 原地展示删除/新增对比，提供 `印入`、`掀开` 与 **`改写并固化为此后批注样式`**；「印入」后 `0.4s` 橙虚线转朱红实线落盘 |

### 4.3 全站昼夜主题切换（V1 / V1.5 动效插槽）与画布核心巧思
- **全站 3 页同步切换**：统一入口 `setTheme(next, { transition: 'wipe' | 'bow' | 'shade' | 'none' })`。
  - **V1 标配（`wipe`）**：`View Transitions API`（浏览器自带页面转场接口）`400ms` 圆形光带擦过（遵循 `prefers-reduced-motion`），保证 `480px` 窄栏与测试稳过。
  - **V1.5 巧思插槽 A（`bow` 弯弓射箭弹变）**：按住拉出弹性弓弦过半松手回弹翻页，视觉记忆极强（适合短视频前 3 秒演示）。
  - **V1.5 巧思插槽 B（`shade` 舷窗遮光板）**：顺轨道下拉遮光板过半锁入黑曜石夜间，最贴合建筑师稿桌安静手感。
- **画布克制 4 巧思**：① 提案原地审批且风格可改可固化、② 问 AI 上游聚光灯（无关卡褪暗至 25%）、③ 无壳实拍与无框蓝图混排、④ 景深降噪缩放（全览隐藏碎字，反向放大保留 `≥11px` 连线关键词与焦橙焦点框）。

---

## 五、3 页最终 Gemini 网页生图提示词（可直接复制）

### Prompt 1：第 1 页・玄关欢迎页（日间暖纸 · 目录搜索 + 6 文件夹含 `SKILL` 朱红资产夹 + 翻页线索）

```text
High-end desktop UI design mockup of a minimalist personal thinking studio homepage ("Quiet Architect's Studio"), 16:9 widescreen aspect ratio.
Color palette: warm architectural drafting paper background (#F2EFE9), deep charcoal ink (#1A1917), muted warm gray secondary text (#5C5852), pure white (#FFFFFF), deep vermilion (#783333) strictly for the static brand/skill folder, and restrained burnt orange (#E8540F) only for a single active focus detail.
Layout with generous whitespace and diagonal balance:
- Bottom-left area (clean editorial personal signature block, no card box): a small tasteful circular monochrome avatar beside a casual handwritten brush greeting "嗨，芯火" in charcoal ink, followed by a concise 1-line blessing underneath ("把复杂问题留在桌面上，亲手想透再带走。"), below it a crisp pure black minimal geometric square monogram logo "XH" (with clean center gap, no vermilion tint), next to 3 tiny 1.5px stroke-only minimalist platform icons (no filled badges), and one small tasteful matte static vintage desk sticker neatly placed beside them.
- Center-right main area:
  - Top of the folder grid: a single clean pill-shaped frosted glass directory search bar (placeholder text "搜索文件夹或个人技能..." in muted warm gray, magnifying glass icon, subtle 1px border).
  - Main grid below search: cleanly aligned 2x3 grid showing exactly 6 double-layered matte-frosted folders with gentle rounded top tabs (no vertical scrollbar, no glossy plastic glare, no colorful neon gradients or swirling waves—only calm solid paper-matte textures with subtle 2% fine paper grain and 0.5px inner paper edge): 2 paper-white folders, 2 warm stone-gray folders (#EDE9E1), 1 matte charcoal folder (#171716 with crisp light text), and 1 deep vermilion folder (#783333 with warm off-white text, titled "我的方法与技能" with a tiny crisp monospace micro-tag "SKILL" in the top corner). Each folder displays a short Chinese title and crisp tabular count ("6 张卡" / "4 套方法"), plus a small minimal "+" button and subtle three-dots icon.
  - Below the 6 folders: 2 tiny 4px pagination dots (first dot active vermilion, second dot faint gray) indicating more folders exist, plus one subtle translucent chevron ">" arrow hovering gently on the right edge of the grid.
- Bottom-right corner: one minimal frosted circular floating "+" cross button (44x44px, 1px hairline border).
No left sidebar, no top navigation bar, no dashboard stats, ultra-clean Swiss editorial minimalism, flat subtle optical elevation shadows, crisp Chinese typography.
```

### Prompt 2：第 2 页・主题藏书页（弧线卡 + 玻璃搜索 + 自适应唱片书脊 + 抽出预览）

```text
High-end desktop UI design mockup of a minimalist personal knowledge card library inside a topic folder, 16:9 widescreen aspect ratio.
Color palette: warm drafting paper background (#F2EFE9), matte white cards (#FFFFFF), deep charcoal ink (#1A1917), muted warm gray (#5C5852), deep vermilion (#783333) for archived book spine strips, and burnt orange (#E8540F) strictly as a crisp 2px focus ring around the search bar.
Clean 3-tier vertical spatial composition separated purely by generous whitespace (no horizontal divider lines):
1. Upper tier (38% height): a smooth horizontal arc carousel of 5 portrait knowledge card covers. Zero retro pixel noise and zero visible scrollbar. The center focal card is wider, calmer, and slightly scaled forward with soft optical paper shadow, featuring a clean matte cover with 0.5px debossed inner frame and crisp small Chinese title + subtle typography; left and right flanking cards recede cleanly in gentle perspective and lower opacity.
2. Middle tier: a sleek floating translucent frosted-glass search pill centered cleanly above the shelf (placeholder "按标题、正文或标签搜卡片...", crisp 2px #E8540F burnt-orange focus ring glow, subtle dark border).
3. Lower tier: a spacious adaptive vinyl/book-spine knowledge shelf with comfortable breathing space between vertical spines. Each spine shows a 4px color strip on top/edge (#783333 vermilion for formally archived cards, subtle gray for unfinished drafts), crisp vertical Chinese title text, two-digit monospace number at the bottom ("01" to "12"), and a tiny archive status dot. One spine near the right-center is smoothly pulled upward and enlarged proportionally in-place into a clean 3:4 Dual-Layer Knowledge Card preview overlay showing crisp Chinese sections: "解决：父级 relative 配合子级 absolute 实现层叠", "边界：脱离文档流后须防小屏遮挡", and two clean minimal buttons: "展开画布 ↗" and "补写边界".
- Top-left corner: minimal floating pill "← 玄关 / CSS 布局排查".
- Bottom-right corner: minimal frosted circular floating "+" cross button.
Swiss editorial bookish craft, Apple-level quiet hardware tactile feel, zero clutter, zero neon gradients.
```
> **第 2 页夜间黑曜石版替换句**：
> `Switch to Night Obsidian Theme: deep matte obsidian background (#0B0B0A), charcoal cards (#171716), warm off-white text (#EDEAE3), hairline borders rgba(237,234,227,0.12), muted rose-vermilion spine numbers (#C0857F) paired with deep vermilion 4px spine strips (#783333), dark smoked-glass search pill with crisp #E8540F focus ring.`

### Prompt 3：第 3 页・建筑师思维稿桌（全出血画布 + 6 类媒体 + 可调固化提案批注 + `+` 十字展开详细卡）

```text
High-end desktop UI design mockup of an infinite spatial thinking canvas ("Quiet Architect's Studio"), 16:9 widescreen edge-to-edge full-bleed canvas.
Color palette: warm architectural drafting paper background (#F2EFE9) with ultra-subtle micro dot-grid, crisp charcoal ink (#1A1917), pure white matte paper cards (#FFFFFF), deep vermilion (#783333) for static active permission indicator, and restrained burnt orange (#E8540F) ONLY for the tracing-paper folded corner, tiny indicator dot, and single pending approval badge (with PURE BLACK text #0B0B0A inside the orange badge, never white text).
Strict spatial rules: NO full-width top bar, NO fixed 4-stage progress stepper bar, NO heavy right-side inspector drawer.
- Top-left floating frosted pill island: "←  CSS 层叠排障   已存本地" ("已存本地" in subtle warm gray).
- Top-right floating frosted pill island: 3-mode AI permission segmented text switch ("开放 · 智能保护 · 逐步拦截") where "智能保护" is selected in deep vermilion (#783333) with a tiny vertical bar, beside one compact burnt-orange pill badge "待审 1" with sharp black text, plus a clean minimal sun/moon theme switch button.
- Main full-bleed canvas showing an airy non-linear spatial cluster (not a rigid vertical flowchart) with 4 clearly differentiated minimalist physical media elements:
  1. Top-left frameless Swiss editorial typography directly on the paper: small monospace "01", bold Chinese heading "为什么文字压不住图片？" and subtle 1-line subtitle.
  2. A physical matte white index card titled "我的猜测" with tight height fitting the short text and a tiny minimal padlock icon in the top-right corner indicating human-locked ownership.
  3. Directly on the paper (no white card shell): a clean crisp black architectural SVG diagram comparing "Flex 排列" vs "定位层叠" with a single burnt-orange highlight arrow pointing to the key Z-axis relation, connected by a delicate curved line to a frameless real browser screenshot thumbnail (no heavy card header, only 1px hairline border + small monospace caption "localhost-capture.png" below, with a crisp 1px burnt-orange callout line pointing right onto the overlap bug area inside the screenshot).
  4. Below it, one flat horizontal audio memo strip card (left minimal play button, thin minimalist static monochrome waveform bar partially filled in vermilion, right monospace "01:24", 1-line collapsed transcript caption) showing multi-media support.
  5. Overlaid slightly in-place directly on top of an existing card on the right: a semi-transparent vellum tracing-paper AI approval sheet (rgba(255,255,255,0.92), 1px dashed burnt-orange border, crisp 14x14 solid #E8540F folded corner on top-right) showing clean inline red-strikethrough and green-plus text diff and subtle bottom actions: "● 印入", "掀开", and a tiny muted text link "调整样式/固化".
- Bottom-center: compact floating frosted tool dock (Cursor, Hand, Card, Frame, Connect, Pen, Undo, 100%).
- Bottom-right corner: circular "+" cross button rotated 45° into "×", cleanly expanding upward into 4 tiny crisp rounded detail cards with short subtitles ("回玄关 · 主题与技能", "当前藏书架 · 抽卡筛选", "新建画布 · 空白/套用模板", "固化为 Skill · 沉淀本次排布").
Quiet Apple-hardware precision, tactile Swiss stationery aesthetic, crisp readable Chinese typography.
```
> **第 3 页夜间黑曜石版替换句**：
> `Switch to Night Obsidian Theme: deep matte obsidian drafting desk background (#0B0B0A) with ultra-faint architectural grid dots, obsidian matte cards (#171716) with 1px hairline borders rgba(237,234,227,0.10), warm off-white primary text (#EDEAE3), muted rose-vermilion (#C0857F) for the active "智能保护" label, SVG blueprint drawn in crisp off-white lines (#EDEAE3) with a single #E8540F highlight, and semi-transparent dark vellum tracing paper (rgba(242,239,233,0.055) fill + 1px rgba(237,234,227,0.14) crisp border + 1px dashed #E8540F border + 14x14 #E8540F folded corner, orange badge keeping pure black text #0B0B0A).`

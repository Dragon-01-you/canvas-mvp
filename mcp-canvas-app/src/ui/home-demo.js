/**
 * 独立预览（没有接上宿主）时的示范主题匣与技能清单。
 * 结构与 app_list_workspace_overview 的返回体保持一致：
 * 5 只主题匣 + 1 只黑砚台 SKILL 匣 + 1 个新建槽 = 7 个槽位，正好把 3×2 网格顶到第 2 页。
 */

const now = Date.now();
const hoursAgo = (h) => now - h * 3600 * 1000;function canvasItem(title, folderId, h) {
  return { kind: "canvas", title, path: `${folderId}/${title}.canvas`, mtimeMs: hoursAgo(h) };
}

function cardItem(title, folderId, h) {
  return { kind: "card", title, path: `${folderId}/${title}.card.md`, mtimeMs: hoursAgo(h) };
}

export const DEMO_OVERVIEW = {
  vaultDir: "（独立预览：尚未接上工作区）",
  folders: [
    {
      folderId: "CSS 布局排查",
      title: "CSS 布局排查",
      sealedCount: 6,
      activeCount: 3,
      latestCardTitle: "06 · flex 撑不满高",
      items: [
        cardItem("06 · flex 撑不满高", "CSS 布局排查", 2),
        canvasItem("07 · 三栏卡在第二行", "CSS 布局排查", 5),
        cardItem("05 · 绝对定位跑出父盒", "CSS 布局排查", 26),
        canvasItem("04 · 卡片贴不到底", "CSS 布局排查", 40),
        canvasItem("03 · 清除浮动那一步", "CSS 布局排查", 60),
      ],
    },
    {
      folderId: "数据库连接池",
      title: "数据库连接池",
      sealedCount: 4,
      activeCount: 2,
      latestCardTitle: "04 · 连接为什么不回收",
      items: [
        cardItem("04 · 连接为什么不回收", "数据库连接池", 8),
        canvasItem("05 · 事务里再借一次", "数据库连接池", 14),
        cardItem("03 · 最小连接数定几", "数据库连接池", 70),
      ],
    },
    {
      folderId: "网页实训 Debug",
      title: "网页实训 Debug",
      sealedCount: 3,
      activeCount: 4,
      latestCardTitle: "08 · 表单提交后空白页",
      items: [
        canvasItem("08 · 表单提交后空白页", "网页实训 Debug", 4),
        canvasItem("09 · 图片路径 404", "网页实训 Debug", 22),
        cardItem("07 · 样式全没生效", "网页实训 Debug", 48),
      ],
    },
    {
      folderId: "一人公司选题池",
      title: "一人公司选题池",
      sealedCount: 2,
      activeCount: 5,
      latestCardTitle: "03 · 谁真的会为它掏钱",
      items: [
        canvasItem("05 · 先卖再做还是先做再卖", "一人公司选题池", 6),
        cardItem("03 · 谁真的会为它掏钱", "一人公司选题池", 30),
        canvasItem("04 · 一次只验证一个假设", "一人公司选题池", 52),
      ],
    },
    {
      folderId: "Agent 工程化",
      title: "Agent 工程化",
      sealedCount: 7,
      activeCount: 2,
      latestCardTitle: "11 · 上下文压缩前先回流",
      items: [
        cardItem("11 · 上下文压缩前先回流", "Agent 工程化", 3),
        canvasItem("12 · 单轮五张卡的硬闸", "Agent 工程化", 12),
        cardItem("10 · 工具调用失败怎么退", "Agent 工程化", 66),
      ],
    },
  ],
  skills: [
    {
      id: "skills/提问先行.skill.md",
      name: "提问先行",
      kind: "skill",
      path: "skills/提问先行.skill.md",
      summary: "先只放一张问题锚点卡：谁卡住、卡在什么现象、做到什么程度算解决；写不清就不许往下铺卡。",
      mtimeMs: hoursAgo(20),
    },
    {
      id: "skills/截图并排比对.skill.md",
      name: "截图并排比对",
      kind: "skill",
      path: "skills/截图并排比对.skill.md",
      summary: "先写下事前预测，再去真跑一遍，把真实截图拖到预测旁边并排看：错在哪一行，自己说出来。",
      mtimeMs: hoursAgo(34),
    },
    {
      id: "skills/收口三问.skill.md",
      name: "收口三问",
      kind: "skill",
      path: "skills/收口三问.skill.md",
      summary: "解决什么、怎么做、什么情况下不管用；三栏必须本人手写，空着一栏就不许封存。",
      mtimeMs: hoursAgo(58),
    },
    {
      id: "skills/三栏笔记.layout.json",
      name: "三栏笔记",
      kind: "layout",
      path: "skills/三栏笔记.layout.json",
      summary: "布局模板：锚点左、主线中、边界右的三栏骨架，起手后再按真实问题自己挪。",
      mtimeMs: hoursAgo(72),
    },
  ],
};

/**
 * 独立预览里新建的主题匣先记在模块这一层：
 * 进第 3 页再回玄关，这一轮建的匣还在，不用等接上宿主。
 */
const extraFolders = [];

export function addDemoFolder(folder) {
  if (!folder || !folder.folderId) return;
  const rest = extraFolders.filter((item) => item.folderId !== folder.folderId);
  extraFolders.length = 0;
  extraFolders.push(folder, ...rest);
}

export function demoOverview() {
  return { ...DEMO_OVERVIEW, folders: [...extraFolders, ...DEMO_OVERVIEW.folders] };
}

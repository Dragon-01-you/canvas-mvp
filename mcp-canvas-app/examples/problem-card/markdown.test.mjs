import test from "node:test";
import assert from "node:assert/strict";

import { fileNameOf, toMarkdown } from "./markdown.js";

const FULL_CARD = {
  problem: "说不清要做什么",
  who: "刚接手的实习生",
  scene: "写第一份周报",
  blocker: "不知道该报什么算有价值",
  success: "周报里有一条能被主管追问的结论",
  context: "问过同事，得到的是「多写点」",
  benchmark: "看过组里老员工的周报模板",
};

test("六格填满的卡导出成固定结构的 Markdown：标题、完整度、六个小节按 schema 顺序", () => {
  assert.equal(
    toMarkdown(FULL_CARD),
    [
      "# 问题卡：说不清要做什么",
      "",
      "> 六格完整度：6/6",
      "",
      "## 谁",
      "",
      "刚接手的实习生",
      "",
      "## 什么场景",
      "",
      "写第一份周报",
      "",
      "## 被什么挡住",
      "",
      "不知道该报什么算有价值",
      "",
      "## 成功标准",
      "",
      "周报里有一条能被主管追问的结论",
      "",
      "## 上下文",
      "",
      "问过同事，得到的是「多写点」",
      "",
      "## 对标",
      "",
      "看过组里老员工的周报模板",
      "",
    ].join("\n"),
  );
});

test("没填的格子导出成待补标记，头部标出还差哪几格，标题回退到占位", () => {
  assert.equal(
    toMarkdown({ who: "刚接手的实习生" }),
    [
      "# 问题卡：（还没写原话）",
      "",
      "> 六格完整度：1/6，还差：什么场景、被什么挡住、成功标准、上下文、对标",
      "",
      "## 谁",
      "",
      "刚接手的实习生",
      "",
      "## 什么场景",
      "",
      "_待补_",
      "",
      "## 被什么挡住",
      "",
      "_待补_",
      "",
      "## 成功标准",
      "",
      "_待补_",
      "",
      "## 上下文",
      "",
      "_待补_",
      "",
      "## 对标",
      "",
      "_待补_",
      "",
    ].join("\n"),
  );
});

test("导出文件名按本地日期生成", () => {
  assert.equal(fileNameOf(new Date("2026-12-18T10:00:00+08:00")), "问题卡-2026-12-18.md");
});

test("原话里的换行不会把标题截断，也不会多长出小节", () => {
  const md = toMarkdown({ problem: "说不清\n真正要做什么", who: "刚接手的实习生" });
  assert.equal(md.split("\n")[0], "# 问题卡：说不清 真正要做什么");
  assert.equal(md.match(/^## /gm).length, 6);
});

test("格子内容以井号开头时不会伪造出第七个小节", () => {
  const md = toMarkdown({ who: "## 谁", scene: "# 随便写点" });
  assert.equal(md.match(/^## /gm).length, 6);
  assert.ok(md.includes("## 谁\n\n\\## 谁"), "以井号开头的正文要转义后原样保留");
});

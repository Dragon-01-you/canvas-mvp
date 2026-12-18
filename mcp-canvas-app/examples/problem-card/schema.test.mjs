import test from "node:test";
import assert from "node:assert/strict";

import { FIELDS, createEmptyCard, normalizeCard, completeness, parseDraft } from "./schema.js";

test("六格 schema 按追问顺序给出六个固定键与中文标签", () => {
  assert.deepEqual(
    FIELDS.map((field) => field.key),
    ["who", "scene", "blocker", "success", "context", "benchmark"],
  );
  assert.deepEqual(
    FIELDS.map((field) => field.label),
    ["谁", "什么场景", "被什么挡住", "成功标准", "上下文", "对标"],
  );
});

test("新建空卡：问题原话可有可无，六格一律是空串", () => {
  const card = createEmptyCard("说不清要做什么");
  assert.equal(card.problem, "说不清要做什么");
  for (const field of FIELDS) assert.equal(card[field.key], "");
  assert.equal(createEmptyCard().problem, "");
});

test("规范化：去首尾空白、丢掉 schema 不认识的键、缺的格补空串", () => {
  const card = normalizeCard({
    problem: "  说不清要做什么  ",
    who: "  刚接手的实习生 ",
    scene: "写周报",
    blocker: "",
    success: "   ",
    context: "试过问同事",
    benchmark: "看别人怎么问",
    内部字段: "不该留下",
  });
  assert.deepEqual(card, {
    problem: "说不清要做什么",
    who: "刚接手的实习生",
    scene: "写周报",
    blocker: "",
    success: "",
    context: "试过问同事",
    benchmark: "看别人怎么问",
  });
});

test("规范化：非字符串与 null 一律当空，不抛错", () => {
  const card = normalizeCard({ problem: null, who: 42, scene: undefined });
  assert.equal(card.problem, "");
  assert.equal(card.who, "");
  assert.equal(card.scene, "");
  assert.equal(card.blocker, "");
});

test("完整度：数已填格数，空缺用中文标签列出来，不暴露内部键名", () => {
  const card = normalizeCard({ problem: "说不清", who: "实习生", scene: "写周报", blocker: "不敢下判断" });
  const state = completeness(card);
  assert.equal(state.filled, 3);
  assert.equal(state.total, 6);
  assert.equal(state.ready, false);
  assert.deepEqual(state.missing, ["成功标准", "上下文", "对标"]);
});

test("完整度：六格全填满即 ready，missing 为空", () => {
  const card = normalizeCard({
    problem: "说不清",
    who: "实习生",
    scene: "写周报",
    blocker: "不敢下判断",
    success: "周报里有明确结论",
    context: "问过同事",
    benchmark: "看别人怎么写",
  });
  const state = completeness(card);
  assert.equal(state.filled, 6);
  assert.equal(state.ready, true);
  assert.deepEqual(state.missing, []);
});

test("读草稿：坏 JSON 与空值都当没有草稿，不抛错", () => {
  assert.deepEqual(parseDraft("{坏掉的"), createEmptyCard());
  assert.deepEqual(parseDraft(null), createEmptyCard());
  assert.deepEqual(parseDraft("   "), createEmptyCard());
});

test("读草稿：好 JSON 走规范化后取出，外部多写的键被丢掉", () => {
  const card = parseDraft(JSON.stringify({ problem: " 说不清 ", who: "实习生", 老版本字段: "x" }));
  assert.equal(card.problem, "说不清");
  assert.equal(card.who, "实习生");
  assert.equal("老版本字段" in card, false);
  assert.equal(card.scene, "");
});

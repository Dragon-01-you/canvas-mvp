/**
 * 六格 schema 是唯一真源：界面文案、导出的键名与顺序都从这里取。
 * 这一层不碰 document、不碰 localStorage，Node 里可以直接测。
 */

export const FIELDS = Object.freeze([
  { key: "who", label: "谁", ask: "这个问题落在谁身上？说具体的人，不写「用户」。" },
  { key: "scene", label: "什么场景", ask: "他在做什么事情的时候被卡住？" },
  { key: "blocker", label: "被什么挡住", ask: "具体卡在哪一步：缺信息、缺工具，还是不敢下判断？" },
  { key: "success", label: "成功标准", ask: "怎样算解决了？写成能看出对错的一句话。" },
  { key: "context", label: "上下文", ask: "有哪些已知条件和已经试过的办法？" },
  { key: "benchmark", label: "对标", ask: "别人或别的产品怎么解决这件事？" },
]);

export const FIELD_KEYS = Object.freeze(FIELDS.map((field) => field.key));

/** 新建一张空卡：问题原话可以后补，六格一律从空开始。 */
export function createEmptyCard(problem = "") {
  const card = { problem: String(problem ?? "") };
  for (const key of FIELD_KEYS) card[key] = "";
  return card;
}

function textOf(value) {
  return typeof value === "string" ? value.trim() : "";
}

/** 外部输入（localStorage、粘贴、旧草稿）进来先过这一层：只留 schema 认识的键，值去首尾空白。 */
export function normalizeCard(input) {
  const source = input && typeof input === "object" ? input : {};
  const card = createEmptyCard(textOf(source.problem));
  for (const key of FIELD_KEYS) card[key] = textOf(source[key]);
  return card;
}

/** 空格子不拦着用，只把「还差哪几格」摊开，免得把没想清楚当成想清楚了。 */
export function completeness(card) {
  const missing = FIELDS.filter((field) => textOf(card && card[field.key]) === "");
  return {
    filled: FIELDS.length - missing.length,
    total: FIELDS.length,
    ready: missing.length === 0,
    missing: missing.map((field) => field.label),
  };
}

/** 读本地草稿：坏 JSON 当作没存过，宁可空白一片也不白屏。 */
export function parseDraft(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return createEmptyCard();
  try {
    return normalizeCard(JSON.parse(raw));
  } catch {
    return createEmptyCard();
  }
}




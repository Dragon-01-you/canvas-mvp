/**
 * 导出层：输入一张问题卡，输出稳定的 Markdown 文本。
 * 结构固定（标题 / 完整度 / 六格小节），这样贴进工单或画布不会每次都不一样。
 */

import { FIELDS, completeness, normalizeCard } from "./schema.js";

const PENDING = "_待补_";

/** 标题只能是单行：原话里换行会把标题拦腰截断，后面的正文掉出去。 */
function titleOf(problem) {
  const oneLine = problem.replace(/\s+/g, " ").trim();
  return oneLine || "（还没写原话）";
}

/** 正文以井号开头时会伪造出小节，把行首井号转义掉，内容照原样留住。 */
function escapeHeadings(text) {
  return text
    .split("\n")
    .map((line) => line.replace(/^(#+)/, "\\$1"))
    .join("\n");
}

export function toMarkdown(input) {
  const card = normalizeCard(input);
  const state = completeness(card);
  const line = state.ready
    ? `> 六格完整度：${state.filled}/${state.total}`
    : `> 六格完整度：${state.filled}/${state.total}，还差：${state.missing.join("、")}`;
  const blocks = [`# 问题卡：${titleOf(card.problem)}`, line];
  for (const field of FIELDS) {
    blocks.push(`## ${field.label}`, card[field.key] ? escapeHeadings(card[field.key]) : PENDING);
  }
  return `${blocks.join("\n\n")}\n`;
}

/** 下载文件名只带日期：问题原话里可能有标点和斜杠，不适合直接进文件名。 */
export function fileNameOf(now = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `问题卡-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.md`;
}

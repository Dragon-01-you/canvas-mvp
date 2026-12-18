/**
 * 导出层：输入一张问题卡，输出稳定的 Markdown 文本。
 * 结构固定（标题 / 完整度 / 六格小节），这样贴进工单或画布不会每次都不一样。
 */

import { FIELDS, completeness, normalizeCard } from "./schema.js";

export const PENDING = "_待补_";

export function toMarkdown(input) {
  const card = normalizeCard(input);
  const state = completeness(card);
  const title = card.problem || "（还没写原话）";
  const line = state.ready
    ? `> 六格完整度：${state.filled}/${state.total}`
    : `> 六格完整度：${state.filled}/${state.total}，还差：${state.missing.join("、")}`;
  const blocks = [`# 问题卡：${title}`, line];
  for (const field of FIELDS) {
    blocks.push(`## ${field.label}`, card[field.key] || PENDING);
  }
  return `${blocks.join("\n\n")}\n`;
}

/** 下载文件名只带日期：问题原话里可能有标点和斜杠，不适合直接进文件名。 */
export function fileNameOf(_card, now = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `问题卡-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.md`;
}


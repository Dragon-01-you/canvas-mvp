/**
 * 界面层：只做三件事——把 schema 渲染成输入框、把输入写回本地草稿、把卡片导出成 Markdown。
 * 所有判断逻辑都在 schema.js / markdown.js 里，这一层不写业务规则。
 */

import { FIELDS, createEmptyCard, normalizeCard, completeness, parseDraft } from "./schema.js";
import { fileNameOf, toMarkdown } from "./markdown.js";

const STORAGE_KEY = "problem-card.v1";
const SAVE_DELAY_MS = 250;

const problemInput = document.querySelector("#problem");
const fieldsHost = document.querySelector("#fields");
const statusLine = document.querySelector("#status");
const savedLine = document.querySelector("#saved");
const exportButton = document.querySelector("#export");
const clearButton = document.querySelector("#clear");

/** 浏览器可能整个禁掉 localStorage（隐私模式、file:// 的某些实现），失败只降级不炸。 */
function readDraft() {
  try {
    return parseDraft(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return createEmptyCard();
  }
}

function writeDraft(card) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(card));
    return true;
  } catch {
    return false;
  }
}

let card = readDraft();
let saveTimer = null;
const inputs = new Map();

function renderFields() {
  fieldsHost.textContent = "";
  for (const field of FIELDS) {
    const section = document.createElement("section");
    section.className = "card";

    const label = document.createElement("label");
    label.textContent = field.label;
    label.htmlFor = `field-${field.key}`;

    const ask = document.createElement("p");
    ask.className = "ask";
    ask.textContent = field.ask;

    const input = document.createElement("textarea");
    input.id = `field-${field.key}`;
    input.rows = 2;
    input.value = card[field.key];
    input.addEventListener("input", () => {
      card = normalizeCard({ ...card, [field.key]: input.value });
      scheduleSave();
      renderStatus();
    });

    inputs.set(field.key, input);
    section.append(label, ask, input);
    fieldsHost.append(section);
  }
}

function renderStatus() {
  const state = completeness(card);
  statusLine.classList.toggle("ready", state.ready && card.problem !== "");
  if (state.ready && card.problem === "") {
    statusLine.textContent = "六格填满了，但问题原话还空着，先写一句再导出。";
    return;
  }
  if (state.ready) {
    statusLine.textContent = "六格都填满了，可以导出拿去开工单。";
    return;
  }
  statusLine.textContent = "";
  const filled = document.createElement("b");
  filled.textContent = `${state.filled}/${state.total}`;
  statusLine.append("已填 ", filled, ` 格，还差：${state.missing.join("、")}（空格子不拦着导出）`);
}

function scheduleSave() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const ok = writeDraft(card);
    savedLine.textContent = ok ? `已存到本机 ${new Date().toLocaleTimeString("zh-CN")}` : "这个浏览器存不了本地草稿，内容只在当前页面里";
  }, SAVE_DELAY_MS);
}

function download() {
  const text = toMarkdown(card);
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileNameOf();
  document.body.append(link);
  link.click();
  link.remove();
  // 立刻 revoke 会让一部分浏览器拿不到内容，落出 0 字节文件；等下载启动后再释放。
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

problemInput.value = card.problem;
problemInput.addEventListener("input", () => {
  card = normalizeCard({ ...card, problem: problemInput.value });
  scheduleSave();
  renderStatus();
});

exportButton.addEventListener("click", download);

clearButton.addEventListener("click", () => {
  if (!window.confirm("清空这张问题卡？本地草稿一并删掉。")) return;
  // 先掐掉挂起的保存，否则 250ms 后它会把空草稿写回去，还把「已清空」覆盖成「已存到本机」。
  window.clearTimeout(saveTimer);
  card = createEmptyCard();
  problemInput.value = "";
  for (const [key, input] of inputs) input.value = card[key];
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 删不掉也不影响页面继续用。
  }
  savedLine.textContent = "已清空";
  renderStatus();
});

renderFields();
renderStatus();

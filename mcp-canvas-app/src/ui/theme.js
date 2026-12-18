/**
 * 全站昼夜双模：document.documentElement.dataset.theme 一键切换，选择持久化到 localStorage。
 * 每次切换都经 applyThemeConfig 写入 Flexoki 全站变量与用户自定义覆写，
 * 让玄关、标本库、思考画布、右侧滑入栏、Skill 文件夹与导览页共享同一配置入口。
 */

import { applyThemeConfig } from "./theme-config.js";

const KEY = "cmv-theme";

export function readTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* 隐私模式下 localStorage 可能不可用，直接回落到日间暖纸 */
  }
  // 稿桌的身份色是日间 Flexoki 暖纸：没有手动选过就先给日间，选过就照存的来。
  return "light";
}

export function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* 存不了就算了，界面照常切 */
  }
  applyThemeConfig(next);
  return next;
}
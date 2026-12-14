/**
 * 全站昼夜双模：document.documentElement.dataset.theme 一键切换，选择持久化到 localStorage。
 */

const KEY = "cmv-theme";

export function readTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* 隐私模式下 localStorage 可能不可用，直接回落到日间暖亚麻 */
  }
  // 稿桌的身份色是日间暖亚麻：没有手动选过就先给日间，选过就照存的来。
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
  return next;
}

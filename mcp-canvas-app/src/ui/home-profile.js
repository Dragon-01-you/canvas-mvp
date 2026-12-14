/**
 * 机主名牌：手写笔迹与名字只存本机 localStorage，不落工作区、不上传。
 * 结构：{ name, paths, updatedAt }；paths 是一串 600×200 画板坐标里的 SVG 路径。
 */

const KEY = "cmv_owner_profile";

export function readProfile() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      name: String(parsed.name || "").trim(),
      paths: Array.isArray(parsed.paths) ? parsed.paths.filter((item) => typeof item === "string" && item) : [],
      updatedAt: String(parsed.updatedAt || ""),
    };
  } catch {
    // 存不了也读不了时按「还没签过」处理，界面照常能用。
    return null;
  }
}

export function writeProfile(profile) {
  const next = {
    name: String((profile && profile.name) || "").trim(),
    paths: Array.isArray(profile && profile.paths) ? profile.paths.filter((item) => typeof item === "string" && item) : [],
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式下存不下就算了，本轮仍然按签名渲染 */
  }
  return next;
}

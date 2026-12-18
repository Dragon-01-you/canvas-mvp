#!/usr/bin/env node
/**
 * 构建脚本：src/main.js（React + @xyflow/react）与全部 CSS 打包后内联进 src/template.html。
 * 产物 dist/app.html 零外部脚本、零外部样式、零网络请求，体积不超过 2 MiB。
 */

import { build, transform } from "esbuild";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(dir, "dist");
const templatePath = path.join(dir, "src", "template.html");
const cssPath = path.join(dir, "src", "styles.css");
const entryPath = path.join(dir, "src", "main.js");
const xyflowCssPath = path.join(dir, "node_modules", "@xyflow", "react", "dist", "style.css");

const LIMIT = 2 * 1024 * 1024;

const bundle = await build({
  entryPoints: [entryPath],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: ["chrome111", "safari16"],
  jsx: "automatic",
  loader: { ".js": "jsx" },
  minify: true,
  legalComments: "none",
  charset: "utf8",
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});

const js = bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");

// 出厂骨架样式里若残留纯白字面量（hex 三连），构建时统一收成语义纸色；任何构建产物都不许出现纯白 hex。
const PURE_WHITE_HEX = /#(?:fff(?:fff)?)(?![0-9a-fA-F])/gi;

async function readCss(target) {
  if (!existsSync(target)) throw new Error(`缺少样式文件：${target}`);
  const raw = await fs.readFile(target, "utf8");
  const code = (await transform(raw, { loader: "css", minify: true, charset: "utf8" })).code;
  return code.replace(PURE_WHITE_HEX, "var(--paper)");
}

// 顺序铁律：先 @xyflow/react 官方骨架样式，再本项目设计系统覆盖。
const cssParts = [await readCss(xyflowCssPath), await readCss(cssPath)];
const css = cssParts.join("\n");

let html = await fs.readFile(templatePath, "utf8");
html = html.replace("/*INLINE_STYLES*/", () => css);
html = html.replace("/*INLINE_SCRIPT*/", () => js);

await fs.mkdir(distDir, { recursive: true });
const outPath = path.join(distDir, "app.html");
await fs.writeFile(outPath, html, "utf8");

const bytes = Buffer.byteLength(html, "utf8");
const kb = (bytes / 1024).toFixed(1);
if (bytes > LIMIT) {
  console.error(`构建失败：dist/app.html 为 ${kb} KiB，超过 2 MiB 上限`);
  process.exit(1);
}
console.log(`已生成 dist/app.html · ${kb} KiB · 单文件零外链`);

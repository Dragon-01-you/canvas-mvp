# SOURCE｜Potato skills（第三方 vendor）

- 来源仓库：https://github.com/Chee-0806/potato-skills
- Vendor commit：`87ef4584b934772a7eaeb3d6ecc2b9407fa611e8`
- License：MIT（见同目录 `LICENSE`，Copyright (c) 2026 Chee-0806）
- Vendor 日期：2026-12-18
- 文件数：上游 85（`git archive` 导出的全部受版本控制文件，未做任何增删改）；本文件 `SOURCE.md` 为 vendor 时新增，不计入 85
- 校验方式：`diff -r --exclude=.git <上游浅克隆> mcp-canvas-app/skills/vendor/potato` 无差异

## 这是什么

Lauren Tan（@poteto）思路的中文工作流技能包（reframe / sharpen / interview / restate / blindspots / plain-first / no-patch / verify / simplify 等）。
和 mattpocock 那套一样，它只是**可替换的执行层**，不是产品默认流程，未接进 `src/ui`、`server.mjs`、`src/core`。

## 上游文件原样保留说明

- `README.md`、`LICENSE`、`CONTRIBUTING.md`、`.claude-plugin/`、`bench/`、`scripts/`、`.github/` 都是上游原文件，内容一字未改。
- `bench/` 是上游的评测脚本与样例工程，本仓库不执行、不纳入 `npm run build` 与 `npm test`。

## 常用入口

- 拿不准用哪个：`skills/potato-router/SKILL.md`
- 问题表述不对：`skills/potato-reframe/SKILL.md`
- 磨需求：`skills/potato-sharpen/SKILL.md`
- 访谈：`skills/potato-interview/SKILL.md`
- 复述：`skills/potato-restate/SKILL.md`
- 找盲点：`skills/potato-blindspots/SKILL.md`
- 先用手边最简单工具：`skills/potato-plain-first/SKILL.md`
- 不打补丁：`skills/potato-no-patch/SKILL.md`
- 验证交付物：`skills/potato-verify/SKILL.md`
- 删复杂度：`skills/potato-simplify/SKILL.md`

## 升级方式

换 commit 时整目录替换：`git archive <commit> | tar -x -C mcp-canvas-app/skills/vendor/potato`，再更新本文件的 commit 与日期。
禁止在此目录里做本地修改。

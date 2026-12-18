# SOURCE｜Matt Pocock skills（第三方 vendor）

- 来源仓库：https://github.com/mattpocock/skills
- Vendor commit：`349eb107553f051004ac8fb48323ba4e0e804193`
- License：MIT（见同目录 `LICENSE`，Copyright (c) 2026 Matt Pocock）
- Vendor 日期：2026-12-18
- 文件数：上游 239（`git archive` 导出的全部受版本控制文件，未做任何增删改）；本文件 `SOURCE.md` 为 vendor 时新增，不计入 239
- 校验方式：`diff -r --exclude=.git <上游浅克隆> mcp-canvas-app/skills/vendor/mattpocock` 无差异

## 这是什么

Matt Pocock 的全流程工程技能包（grill / to-spec / to-tickets / implement / tdd / code-review / pr / diagnosing-bugs 等）。
在本仓库里它只是**可替换的执行层**：供 Agent 读 `SKILL.md` 后按流程做事，**不是产品默认流程**，
没有接进 `src/ui`、`server.mjs` 或 `src/core`，画布界面也不感知它。

## 上游文件原样保留说明

- `AGENTS.md`、`SCOPE.md`、`GLOSSARY.md`、`docs/`、`.agents/`、`CHANGELOG.md`、`package.json` 等都是上游原文件，内容一字未改。
- 上游 `AGENTS.md` 是给 **upstream 仓库自己**用的协作规则，**不适用于本仓库**；本仓库的规则以根目录 `AGENTS.md` 为准。
- `scripts/`、`bench/`（如存在）是上游工具，本仓库不执行、不纳入 `npm run build` 与 `npm test`。

## 常用入口

- 需求澄清：`skills/productivity/grill-me/SKILL.md`、`skills/engineering/grill-with-docs/SKILL.md`
- 规格：`skills/engineering/to-spec/SKILL.md`
- 工单：`skills/engineering/to-tickets/SKILL.md`
- 实现：`skills/engineering/implement/SKILL.md` + `skills/engineering/tdd/SKILL.md`
- 审查：`skills/engineering/code-review/SKILL.md`

## 升级方式

换 commit 时整目录替换：`git archive <commit> | tar -x -C mcp-canvas-app/skills/vendor/mattpocock`，再更新本文件的 commit 与日期。
禁止在此目录里做本地修改，否则下次替换会冲突。

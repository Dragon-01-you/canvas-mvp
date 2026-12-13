# 本地问题跟踪器规范（Local Markdown Issue Tracker）

本项目的所有需求、底座调研票据与改造任务统一以纯文本 Markdown（轻量标记文本）存放在 `.scratch/` 目录下，不强绑外部平台，方便本地 AI 代理随时读取与更新。

## 目录与命名约定

- 按功能/阶段建子目录：`.scratch/<功能名>/`（例如 `.scratch/foundation-search/`）。
- 规格说明放在：`.scratch/<功能名>/spec.md`。
- 每条具体任务独立建一张编号票据：`.scratch/<功能名>/<NN>-<英文或中文短名>.md`（从 `01` 开始递增，不把多张票据混进同一个大文件）。
- 票据顶部必须包含：
  - `Type:` 任务类型（`research` 调研 / `prototype` 原型 / `grilling` 追问对齐 / `task` 研发执行）
  - `Status:` 当前中文状态标签（见 `docs/agents/triage-labels.md`）
- 后续讨论、验真结论与复盘直接追加在文件末尾的 `## 进展与批注` 小节下方。

## 若后期体量变大需要迁往 GitHub

当单人轻量票据超过本地易维护范围、需要多人协作或外部提单时，可将 `.scratch/` 下仍在推进的票据转建为 GitHub Issues，并同步把本文件切换为 GitHub 跟踪规范。

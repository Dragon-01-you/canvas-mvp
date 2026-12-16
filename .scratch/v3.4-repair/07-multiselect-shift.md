# 07 多选 Shift+点不累加，只认 Ctrl+点

Type: task
Status: AI开发

- 现象：Windows 上 Ctrl+点可累加多选；Shift+点只保留后一张。
- 定位：React Flow 默认多选键为 Meta/Control，应用未给 Shift 绑定或提示。
- 建议改法：Shift+点也累加；或在工具条 / 空白提示「Ctrl+点选」。
- 验收：Ctrl 与 Shift 都能多选并出多选工具条；Esc / 点空白清空选择。

## 进展与批注

2026-12-16：本轮不改硬代码。

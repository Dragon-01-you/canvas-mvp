# potato-skills 发版流程

1. 改 marketplace.json 的 version（语义版本：加技能升 minor）。
2. 更新 README 能力表和推荐顺序。
3. git commit，推送 main。
4. 打 tag：vX.Y.Z，推 tag。
5. 在 GitHub 建 release，写中文说明。
6. 检查 CI 全绿、release 显示为 Latest。
7. 已踩的坑：先建高版本 release 再建低版本，Latest 会标错。

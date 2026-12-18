# 参与 potato-skills

感谢参与。这个仓库的质量不靠感觉，靠可复现的检查。

## 提交前必须通过

```bash
python3 scripts/validate.py       # 一致性检查（清单见脚本 CHECKS）
python3 scripts/negative_test.py  # 负向测试必须全过
python3 -m unittest discover -s bench -p 'test_*.py'
```

改动了 description 或新增技能时，再跑触发测试（需要模型调用）：

```bash
python3 bench/run.py trigger
```

## 新增一个技能

1. 建 `skills/potato-<name>/SKILL.md`，frontmatter 含 `name` 和 `description`。
2. description 必须写清：做什么、什么时候用、含触发短语 `/potato-<name>`。
3. 正文必须含 `## 做法`、`## 可复制提示词` 和 `## 来源`，写明来源类别、可追溯链接和本地改编。
4. 在 README 表格中标出来源与调用方式。仅手动技能需加 disable-model-invocation，并在说明中写明「仅在用户明确调用」。
5. 补齐 `bench/tasks/potato-<name>.json` 和 `bench/trigger/cases.json`，跑
   `python3 scripts/validate.py --only bench-coverage` 直到通过；数量门槛以该检查为准。
6. `marketplace.json` 升 minor 版本，README 顶部数字同步。开发分支允许清单领先最近标签一个 minor。发布时标签必须与清单完全一致。

## 改技能内容

只能由 bench 数据驱动：先跑 `python3 bench/run.py bench --mode full` 拿到基线，
改动后重跑，同一任务的检查项通过数不能倒退。回滚用 `git revert`，不要硬重置。

## 提交

- 一个提交只做一件事，message 用中文写清改了什么、为什么。
- 不要提交 `bench/runs/` 下的原始产出。

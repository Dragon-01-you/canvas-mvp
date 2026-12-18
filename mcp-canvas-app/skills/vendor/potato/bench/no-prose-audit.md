# /potato-no-prose 自审记录（2026-12-17）

范围：本仓库面向贡献者/AI 的说明文字 `README.md`、`CONTRIBUTING.md`、`bench/README.md`；检查器为 `scripts/validate.py`（7 项）与 `scripts/negative_test.py`（7 条负向用例）。

## 三类判定

| 规则文字 | 类别 | 处理 |
| --- | --- | --- |
| `validate.py` 的检查项数量（原「6 项一致性检查」） | 代码已承载 | 删掉数字，改为指向脚本 `CHECKS`，避免每次加检查都改文档 |
| `negative_test.py` 的用例数量（原「负向测试必须 6/6」） | 代码已承载 | 删掉数字，改为「负向测试必须全过」 |
| 新增技能的触发用例/任务数量门槛（原写在 CONTRIBUTING 第 5 步） | 已可机械化，且已写入 `validate.py` 的 `bench-coverage` | 删掉散落门槛，改为跑 `validate.py --only bench-coverage` |
| bench 产物写到哪里（原写在 bench/README「命令」段） | 代码 + `.gitignore` + 目录树已承载 | 删掉整句重复说明 |
| 技能方法论、边界、诚实短板 | 只能靠判断 | 保留，并新增 `/potato-no-prose` 的原创中文适配 |

## 删前 / 删后证据

| # | 文件 | 删前 | 删后 | 承接检查 |
| --- | --- | --- | --- | --- |
| 1 | `CONTRIBUTING.md` | `python3 scripts/validate.py       # 6 项一致性检查` | `python3 scripts/validate.py       # 一致性检查（清单见脚本 CHECKS）` | `scripts/validate.py` 的 `CHECKS` |
| 2 | `CONTRIBUTING.md` | `python3 scripts/negative_test.py  # 负向测试必须 6/6` | `python3 scripts/negative_test.py  # 负向测试必须全过` | `scripts/negative_test.py` 的 `CASES` |
| 3 | `CONTRIBUTING.md` | 「在 bench/tasks 加至少 2 条任务（带可核对检查项），在 trigger/cases 加至少 5 条正例和 5 条反例。」（2 行） | 「补齐两个文件，跑 `python3 scripts/validate.py --only bench-coverage` 直到通过；数量门槛以该检查为准。」（2 行） | `validate.py` 的 `bench-coverage` + `negative_test.py` 的 `bench-coverage` 负向用例 |
| 4 | `bench/README.md` | 「结果写入 `bench/RESULTS.md` 和 `bench/trigger/RESULTS.md`；原始产出在 `bench/runs/`（已 gitignore）。」 | 整句删除 | `bench/run.py` 的写入路径、`.gitignore` 的 `bench/runs/`、同文件目录树 |

## 字节/行数

用 `git diff HEAD --stat` 与 `git show HEAD:<file>` 对比：

- `bench/README.md`：1523 → 1405 字节（−118），删除 1 句重复说明，同步 29 条任务 / 110 条触发用例 / 10 技能口径。
- `CONTRIBUTING.md`：1341 → 1375 字节（+34），删除 4 处重复条文；增量来自第 5 步新增的「以检查为准」指向和新技能行前的说明，不含新方法论文字。
- 本轮改动共删 4 处重复条文（上表 1–4），全部有代码或检查承接；未删除任何安全/运行时规则（本仓库没有此类规则）。
- `README.md` 的增量来自新增 `/potato-no-prose` 能力行、推荐顺序行、溯源链接和全量基准表，不属于删减项。

## 边界（诚实说明）

- 本次只做了仓库说明文字的三类分类与删除；没有对外部用户仓库执行三臂盲测，也没有新增无法验证的「最佳实践」长文。
- 所有删除均可用 `git diff HEAD -- CONTRIBUTING.md bench/README.md scripts/` 复核。

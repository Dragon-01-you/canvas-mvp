# 评测使用说明

Python 3.10+，只用标准库。先运行无网络测试。版本标签和故意破坏测试需在带 Git 标签的仓库中运行，源码压缩包可直接运行单元测试和手动命令检查。

```bash
python3 -m unittest discover -s bench -p 'test_*.py'
python3 scripts/validate.py
python3 scripts/negative_test.py
python3 bench/run.py trigger --policy-only
```

## 分开看三种结果

1. 方法忠实度：手动技能看显式命令和相似普通问题是否被区别对待。离线模式只检查标签与调用标记。带模型的触发测试分开标注显式命令和自然请求。
2. 实际结果：看程序验证器、逐项理由和未满足的条件。技能专属流程题会把命令同时展示给两组，只有 s0 提供技能全文。两组都没有网页工具，requires_web 指定的检查项（序号从 1 开始）一律记未通过，单列原因为 capability。
3. 成本：看时间、token 和工具调用，不能用便宜替代结果或规定步骤。

## 独立判分（可选）

默认评委沿用执行后端。可把 BENCH_JUDGE_CLI 指向可信可执行文件的绝对路径，评委程序在独立临时目录运行，从标准输入读取判分请求，向标准输出写请求规定的 JSON。该选项也适用于技能读评。逐项判定不发送分组名或运行目录，技能读评会看技能正文。独立命令不保证独立供应商，运行前应核对其实际后端和可发送的材料。适配器故障不会回退到同一模型。

## 恢复中断的评测

纯文本对照测试可沿用原命令，追加 `--resume` 和运行目录名（不含路径）。会校验任务、技能、评测脚本、模型参数和工具模式，复用已完成的答复、逐项判定和读评。未完成的整题作答会重跑。使用文件工具或变更评测条件后请新开运行。恢复前确认服务仍映射到同一实际模型。

## 模型评测

使用 ANTHROPIC_API_KEY 或 ANTHROPIC_AUTH_TOKEN 时请求 Messages API，可用 ANTHROPIC_BASE_URL 指定服务。API 需设置服务支持的 BENCH_MODEL。否则调用已登录的 Claude CLI，默认请求 sonnet。模型请求会消耗额度，输入包含任务文件及相应技能文档。

```bash
python3 bench/run.py bench --mode smoke --skills potato-interview potato-verify
python3 bench/run.py bench --mode full
python3 bench/run.py bench --skills potato-plain-first --mode full --repeat 3
python3 bench/run.py trigger
```

- smoke 取每个技能首题，full 读取全部任务。重复对照时保持模型、工具、任务与判分标准不变。BENCH_JOBS 控制并发。
- CLI 需要支持 --safe-mode 和 --strict-mcp-config，避免加载本地个性化内容。默认将题目文件内联，两组均禁用内置工具和 CLI 自动技能。CLI 设置 BENCH_FILE_TOOLS=1 可在可信测试环境中允许读写题目副本，只开放 Read、Write、Edit。目录隔离不等于系统沙箱。
- 触发测试逐题让模型在清单中选一个技能或无。每技能正例至少 80%，反例误触至多 20%。非法选择单独判错。测试的是描述选择，无法保证真实客户端一定调用。
- 任务按带技能 s0、裸跑 x 分组。turns 中每条是固定后续消息，逐轮重放历史。轮次由样本预设，不能据此估算真实用户纠正次数。
- 每次生成独立的 runs/ 子目录。RESULTS.md 为汇总，transcript.json 为逐轮记录，ANSWER.md 为最后答复，meta.json 记录执行成本，checks.json 保留逐项证据。触发测试的 cases.json 可查看误选。原始记录不提交。
- 全项通过要求所有检查同时通过。plain-first 的程序检查单独核对结果块，不运行生成的命令。其余检查默认由同一后端另开请求判定。评委返回缺项、重复序号、错误类型时只重试一次，仍不合格就中止，不能视作零分或通过。
- 一致性统计各轮逐项判定完全相同的任务数，稳定失败也算一致。token 统计输入、输出、缓存写入与读取，含重放，不含评委。工具次数仅统计模型提出的调用。实际计费以服务为准。
- 比较不同后端时分别指定 BENCH_MODEL 运行同一命令，核查报告中的实际模型。执行后端若将不同别名映射到同一模型，只能报告同模型重复。读评模型会随执行模型变化，跨模型优先比较程序检查。
- [历史结果](RESULTS.md) 和 [历史触发结果](trigger/RESULTS.md) 来自 2026-12-17，使用旧任务和旧权重。新版设计依据见 [社区交叉核对](COMMUNITY.md)。

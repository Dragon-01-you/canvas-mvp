# potato-skills · 土豆姐方法论中文技能包

围绕 [Lauren Tan（@poteto）](https://x.com/poteto) 的公开文章和 [pstack](https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack) 整理的 13 个中文技能。项目独立维护。每份 SKILL.md 都标明来源，并附一条可直接使用的中文提示词。

> [v1.7.0 正式版](https://github.com/Chee-0806/potato-skills/releases/tag/v1.7.0) · [下载 13 个技能](https://github.com/Chee-0806/potato-skills/releases/download/v1.7.0/potato-skills-only-1.7.0.zip) · [验证记录](bench/VALIDATION.md)

## 选一个入口

- **明确调用**　需要拓展词汇、提升专业深度、挑战目标或审计规则时，主动发送对应命令。例如 `/potato-reframe 从这份搜索失败记录出发，帮我把需求讲准确`。
- **按需协作**　先看用户卡在哪一步。已有清楚指令就直接做。只有不知道选哪个技能时才需要 router。
- **工程原则**　修根因、查实物和删冗余可随任务自然落实。需要专项分析时再调用对应技能。例如交付 CSV 时本就要检查行数和顺序，无需等待用户输入 verify。

## 13 个技能

| 技能 | 适用场景 | 来源 | 调用方式 |
| --- | --- | --- | --- |
| [`/potato-reframe`](skills/potato-reframe/SKILL.md) | 辨别问题，教 8–12 个术语，向 2–3 个领域借词后重写需求 | 原版翻译 | 明确调用 |
| [`/potato-sharpen`](skills/potato-sharpen/SKILL.md) | 用专家四问深化要求，分清可实验的选择与人的偏好 | 原版翻译 | 明确调用 |
| [`/potato-delusional`](skills/potato-delusional/SKILL.md) | 提出足以改变做法的大胆挑战，给出约束和验证方法 | 社区扩展 | 明确调用 |
| [`/potato-no-prose`](skills/potato-no-prose/SKILL.md) | 把规则转成检查，仅对需要比较的剩余文字做盲测 | 方法提炼 | 明确调用 |
| [`/potato-router`](skills/potato-router/SKILL.md) | 按实际安装清单推荐一个技能并给出依据 | 项目原创 | 按需协作 |
| [`/potato-interview`](skills/potato-interview/SKILL.md) | 目标模糊时逐个提问，直到用户认可目标或要求收尾 | 方法提炼 | 按需协作 |
| [`/potato-restate`](skills/potato-restate/SKILL.md) | 用自己的话复述问题，接管流程前核对做法 | 方法提炼 | 按需协作 |
| [`/potato-blindspots`](skills/potato-blindspots/SKILL.md) | 自动化前查漏，拿真实案例推演并修正规则 | 方法提炼 | 按需协作 |
| [`/potato-plain-first`](skills/potato-plain-first/SKILL.md) | 希望先用现成工具试通一次，再决定是否固化流程 | 方法提炼 | 按需协作 |
| [`/potato-save-skill`](skills/potato-save-skill/SKILL.md) | 将已经跑顺的流程沉淀为可复用的技能 | 项目原创 | 按需协作 |
| [`/potato-no-patch`](skills/potato-no-patch/SKILL.md) | 定位首个错误决策，排查同类路径后做最小充分修复 | 方法提炼 | 工程原则 |
| [`/potato-verify`](skills/potato-verify/SKILL.md) | 逐项核验真实交付物，列出失败和未验证项 | 方法提炼 | 工程原则 |
| [`/potato-simplify`](skills/potato-simplify/SKILL.md) | 优先删除有证据表明多余的复杂度，说明代价 | 方法提炼 | 工程原则 |

## 怎么组合

普通问词如「页面滚动时一直贴在顶部叫什么」直接回答即可。显式调用 reframe 则按原方法完整展开。四个主动技能写入了 `disable-model-invocation: true`，同时在描述里注明边界。宿主能否强制执行该字段及命令前缀，以实际安装环境为准。

同一对话沿用已确认的上下文。跨会话时只交接有内容的字段，后续以用户最新纠正为准。不会自动读写外部记忆或启动其他技能。

```yaml
goal: 去掉订单文件中完全相同的重复行
constraints: 保留表头和第一次出现的顺序
decisions: 不按订单号合并不同金额
assumptions: 输入为 UTF-8
acceptance: 6 行数据应保留 4 行，逐列核对
evidence: bench/tasks/files/plain-first-t1/orders.csv
open_questions: []
```

以仓库这份 CSV 为例，先用 plain-first 去重，再交给 verify 对照原文件验证。若输出顺序为 1001、1003、1002、1004，条数正确但顺序不通过。重复使用且流程稳定后，再按需用 save-skill 保存。

## 安装

解压技能包，把需要的 `potato-*` 目录放进宿主的技能目录，保留子目录。以下 GitHub 安装方式获取远端版本。

### magpie

Library → Skills → 从 GitHub 安装，填入：

```
Chee-0806/potato-skills
```

勾选 13 个 `potato-*` 技能，再在 Library → Skills 里选择要启用的 Agent。

### Claude Code

```
/plugin marketplace add Chee-0806/potato-skills
/plugin install potato-skills@potato-skills
```

### skills CLI

```bash
npx skills add Chee-0806/potato-skills
```

### 手动

```bash
git clone https://github.com/Chee-0806/potato-skills.git
cp -r potato-skills/skills/* ~/.claude/skills/
```

## 怎么验证

13 个技能都有对照任务，包括路由推荐。分别测试触发、交付质量和执行成本。[版本验证记录](bench/VALIDATION.md) · [评测说明](bench/README.md) · [社区交叉核对](bench/COMMUNITY.md)

```bash
python3 scripts/validate.py
python3 -m unittest discover -s bench -p 'test_*.py'
python3 bench/run.py bench --mode smoke
python3 bench/run.py bench --mode full --repeat 3
python3 bench/run.py trigger
```

[旧版对照结果](bench/RESULTS.md) 和 [旧版触发结果](bench/trigger/RESULTS.md) 仅作历史记录。新版修正了权重和判分并更换了部分题目，不应直接比较旧总分。新报告按运行目录保存。

## 反馈与建议

用着不顺手、技能没触发，或者想加新技能：欢迎[开个 issue](https://github.com/Chee-0806/potato-skills/issues) 说一声，中文就行。

## 溯源与致谢

- **原版翻译** 保留上游工作流程，中文示例由本项目撰写。见作者的 [reframe 初版](https://github.com/cursor/plugins/pull/1324) 与[歧义辨别补充](https://github.com/cursor/plugins/pull/1326)。
- **方法提炼** 根据[作者文章](https://x.com/poteto/status/2123159537016533493)、[全文镜像](https://nitter.cf/poteto/article/2123159537016533493)或已合并的 pstack 技能进行改编。独立命令与本地工具属于项目实现。
- **社区扩展** 以作者的方法为起点，吸收社区设计。见 [delusional 提案 #1376](https://github.com/cursor/plugins/issues/1376)，不把提案等同上游实现。
- **项目原创** 由本项目设计工作流、模板或跨包推荐逻辑。相关灵感在相应技能末尾标明。

每个「可复制提示词」都是本项目的使用示例。具体出处和取舍见[方法对照](bench/COMMUNITY.md)。

## License

[MIT](LICENSE)

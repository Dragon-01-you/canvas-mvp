# 方法与实现对照

2026-12-18 · 1.7.0 正式版。按作者公开分享、已合并实现、社区提案、评测工具的顺序审阅。每个技能末尾都有具体来源。

## 1. 作者的工作方法

Lauren Tan 的 [Automate Anything with Grok Bot](https://x.com/poteto/status/2123159537016533493) 在本次审阅中通过[署名全文镜像](https://nitter.cf/poteto/article/2123159537016533493)核对。目标不清时采访，准备接管时复述，自动化前再用实例推演判断边界。分别对应 interview、restate、blindspots。用户已经说明的内容直接沿用，采访结束取决于用户是否认可目标。项目增加可复制的提示词和提前收尾时的草案。

## 2. 已合并的 pstack

比对[固定版本 aa9d1df](https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills)，按各技能用途保留不同要求。

| 技能 | 采用的依据和本地边界 |
| --- | --- |
| reframe | [#1324](https://github.com/cursor/plugins/pull/1324) 的 8–12 个术语、真实链接与 2–3 个相邻领域是显式调用时的核心内容。[#1326](https://github.com/cursor/plugins/pull/1326) 要求遇到歧义先辨别问题。普通问词无需启动该流程。 |
| sharpen | 保留专家、一手材料、具体方法、外部证据四问。用户可以单独深化方案。 |
| no-prose | 依据 [#1422](https://github.com/cursor/plugins/pull/1422)，先证明新检查能拦违规，再删重复文字。剩余内容不足以做盲测时提前结束。阈值是预设示例，计算方向固定为完整中位数减精简中位数。 |
| no-patch | 追到首个错误决策，查同类入口，先想清整体设计再分步交付最小充分改动。 |
| plain-first | 先试通，关注反复纠正的同一要求。无关报错不因次数自动变成永久规则。 |
| router、save-skill | 参考 poteto-help 的求助分流和 automate-me 的工作习惯提炼。跨包映射、五栏模板是本项目设计。 |
| verify、simplify | 将 prove-it-works 和 subtract-before-you-add 改编成独立复核与精简命令。直接验收、降低冗余同样适用于普通任务。20% 只作预算练习。 |

## 3. 社区提案

[作者挑战性提示示例](https://x.com/poteto/status/2126754224843473374) 通过 [issue #1376](https://github.com/cursor/plugins/issues/1376) 的引文和[社区归档](https://poteto.fyi/en/prompts/)交叉核对。提案由 mateolafalce 发起。potato-delusional 借鉴提案，放大用户指定方向，并用约束和验证证据守住边界。100 倍是示例，必须改变做法才算有挑战。

## 4. 评测工具的适用范围

[pstack 的评测流程](https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/eval.md) 建议先做确定性检查，再对主观项进行独立盲评。仓库支持结果块检查和可选评委适配器。默认同后端打分，不声称完成了跨供应商盲评。下面的资料仅用于设计测量手段，不能据此改变作者规定的操作步骤。

| 对照 | 采用的做法 | 在本项目中的边界 |
| --- | --- | --- |
| [Agent Skills 触发指南](https://agentskills.io/skill-creation/optimizing-descriptions) | 加入措辞相近但意图不同的反例。例如「查 bug」与「选查 bug 的技能」 | 名称选择是代理指标，不能等同客户端真的加载了技能 |
| [Anthropic 的开源 skill-creator](https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md) 和 [Agent Skills 输出评测指南](https://agentskills.io/skill-creation/evaluating-skills) | 保存带技能与裸跑的输出、判定证据、耗时和 token | 两者有共同方法来源。不能把它们当作独立实验证据 |
| [SkillsBench 论文](https://arxiv.org/abs/2602.12670) 和 [社区实现](https://github.com/benchflow-ai/skillsbench) | 用程序验证交付结果，按需组合小技能，负收益也报告 | 论文研究其他任务和模型，其平均提升不能外推给本仓库 |
| [Anthropic 多轮 Agent 评测](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) | 同一任务可重复，保留轨迹，区分过程和结果 | 固定用户补充便于对照，不能模拟真实用户的所有分支 |

## 历史探索样本（调整手动调用边界之前）

在同一批 7 题里对照原版和新版描述。直接查错、选排查技能、反复添加例外、采访、补词这五题两版均符合预期。另两题是按原要求验收和最小范围设计，原版返回无，新版选中新增技能。三个 CLI 别名回报的执行模型均为 `auto/deepseek-v4.1-flash[1m]`。这些探索样本存在新增类别优势和批内提示，不能据此认定旧技能准确率提升或跨模型有效。

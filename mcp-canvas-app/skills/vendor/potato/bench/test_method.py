"""Offline contracts for the method. These checks make no model calls."""

import json
import os
import runpy
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import run

SKILLS = run.ROOT / "skills"
compare = runpy.run_path(str(SKILLS / "potato-no-prose/scripts/compare.py"))["compare"]


class MethodTest(unittest.TestCase):
    def test_pruning_direction(self):
        full, short = [84, 86, 85], [80, 79, 81]
        self.assertEqual(compare(full, short, "ok")["建议"], "保留完整说明")
        self.assertEqual(compare(short, full, "ok")["建议"], "采用精简说明")
        self.assertEqual(compare(full, short, "ok", 6)["建议"], "采用精简说明")

    def test_pruning_threshold_uses_median(self):
        self.assertEqual(compare([1, 82, 82], [80] * 3, "ok")["建议"], "保留完整说明")
        self.assertEqual(compare([81, 81, 100], [80] * 3, "ok")["建议"], "采用精简说明")

    def test_failures_block_pruning(self):
        self.assertIn("暂缓", compare([85] * 3, [80] * 3, "unknown")["建议"])
        self.assertIn("退步", compare([85] * 3, [80] * 3, "regressed")["建议"])
        for values in [[90], [85, 86, 87, 88], [81, float("nan"), 82]]:
            with self.assertRaises(ValueError):
                compare(values, [80] * 3, "ok")

    def test_invocation(self):
        policy = run.invocation_policy()
        manual = {
            "potato-" + name
            for name in ["sharpen", "no-prose", "reframe", "delusional"]
        }
        self.assertEqual({k for k, v in policy.items() if v}, manual)
        cases = json.loads((run.BENCH / "trigger/cases.json").read_text())
        self.assertGreater(run.check_manual_cases(cases, policy), 0)
        for task in run.load_tasks(manual, "full"):
            self.assertTrue(task["prompt"].startswith("/" + task["skill"] + " "))
        with self.assertRaises(ValueError):
            run.check_manual_cases(
                [
                    dict(
                        skill="potato-reframe",
                        query="解释 /potato-reframe 用途",
                        should_trigger=True,
                    )
                ],
                policy,
            )

    def test_reframe_contract(self):
        steps = (
            (SKILLS / "potato-reframe/SKILL.md")
            .read_text()
            .split("## 做法")[1]
            .split("## 可复制")[0]
        )
        for phrase in (
            "8–12",
            "2–3 个曾解决类似问题的相邻领域",
            "逐一打开链接",
            "重写原需求",
        ):
            self.assertIn(phrase, steps)
        for t in run.load_tasks(["potato-reframe"], "full"):
            self.assertIn("8–12", "".join(t["checks"]))
            self.assertIn("2–3 个相邻领域", "".join(t["checks"]))

    def test_unverified_citations(self):
        task = run.load_tasks(["potato-reframe"], "smoke")[0]
        items = [
            dict(index=i + 1, passed=True, reason="model assumed success")
            for i in range(len(task["checks"]))
        ]
        with patch.object(
            run, "call_judge", return_value=json.dumps(dict(checks=items))
        ):
            rows = run.judge_checks(task, dict(tools=[], transcript=[]))
        self.assertFalse(rows[3]["passed"])
        self.assertEqual(rows[3]["source"], "capability")

    def test_separate_judge(self):
        with (
            patch.dict(os.environ, {"BENCH_JUDGE_CLI": "independent-judge"}),
            patch.object(
                run.subprocess, "run", return_value=SimpleNamespace(stdout="{}")
            ) as call,
        ):
            self.assertEqual(run.call_judge("anonymous"), "{}")
            self.assertEqual(call.call_args.args[0], ["independent-judge"])
            self.assertEqual(call.call_args.kwargs["input"], "anonymous")

    def test_readme_matches_skill(self):
        readme = (run.ROOT / "README.md").read_text()
        for name, manual in run.invocation_policy().items():
            row = next(
                s for s in readme.splitlines() if f"](skills/{name}/SKILL.md)" in s
            )
            source = (
                (SKILLS / name / "SKILL.md")
                .read_text()
                .split("## 来源")[1]
                .split("**")[1]
            )
            self.assertIn(source, row)
            self.assertEqual("明确调用" in row, manual)

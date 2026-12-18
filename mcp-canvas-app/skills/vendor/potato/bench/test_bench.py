import os
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import run
from grading import parse_checks, pick, total_score, verify


class BenchTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop("BENCH_JUDGE_CLI", None)

    def test_judge_order(self):
        a = dict(index=1, passed=True, reason="yes")
        b = dict(index=2, passed=False, reason="no")
        self.assertEqual(parse_checks({"checks": [b, a]}, 2), [a, b])

    def test_invalid_judge(self):
        row = dict(index=1, passed=False, reason="no")
        for bad in [
            dict(passed="false"),
            dict(passed=1),
            dict(index=True),
            dict(index=0),
            dict(index=2),
            dict(reason=""),
        ]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                parse_checks({"checks": [{**row, **bad}]}, 1)
        for items in ([], [row], [row, row], [row] * 3):
            with self.assertRaises(ValueError):
                parse_checks({"checks": items}, 2)

    def test_weights(self):
        scores = dict.fromkeys([1, 2, 3, 4, 5, 6, 7, 9], 10)
        self.assertEqual(total_score(scores, 10), 100)
        self.assertEqual(total_score(scores, 0), 77)
        with self.assertRaises(ValueError):
            total_score({}, 10)

    def test_pick(self):
        names = {"potato-router", "potato-verify"}
        self.assertEqual(pick("/potato-verify", names), "potato-verify")
        self.assertEqual(pick("无", names), "无")
        self.assertEqual(pick("不要用 potato-router", names), "无效输出")

    def check_output(self, idx, value):
        folder = run.BENCH / "tasks" / "files" / f"plain-first-t{idx}"
        kind = ["csv", "errors", "count"][idx - 1]
        lang = "csv" if idx == 1 else "json"
        return verify(kind, folder, f"```{lang}\n{value}\n```")[0]

    def test_csv(self):
        rows = [
            "order_id,customer,amount",
            "1001,alice,99.00",
            "1002,bob,128.50",
            "1003,carol,45.00",
            "1004,dave,210.00",
        ]
        self.assertTrue(self.check_output(1, "\n".join(rows)))
        for bad in [rows[1:], rows[:-1], rows[::-1], rows + rows[1:2]]:
            self.assertFalse(self.check_output(1, "\n".join(bad)))

    def test_counts(self):
        self.assertTrue(
            self.check_output(
                2, '{"disk usage above 90%":1,"db timeout after 3000ms":4}'
            )
        )
        self.assertFalse(self.check_output(2, '{"db timeout after 3000ms":4}'))
        self.assertTrue(self.check_output(3, '{"count":5}'))
        for bad in (
            '{"count":true}',
            '{"count":5.0}',
            '{"count":4,"count":5}',
            "5",
            "{}",
        ):
            self.assertFalse(self.check_output(3, bad))

    def test_all_tasks(self):
        tasks = run.load_tasks(None, "full")
        self.assertEqual(len(tasks), len({t["id"] for t in tasks}))
        for t in tasks:
            self.assertIn("## 技能指引", run.build_prompt(t, "s0"))
            self.assertNotIn("## 技能指引", run.build_prompt(t, "x"))

    def test_dialogue(self):
        task = run.load_tasks(["potato-interview"], "smoke")[0]
        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(
                run,
                "call_model",
                return_value=(
                    "回复",
                    [],
                    {"input_tokens": 4, "output_tokens": 2},
                    ["mock"],
                ),
            ) as model,
        ):
            result = run.run_one(task, "x", Path(d))
            self.assertEqual(model.call_count, 3)
            self.assertNotIn(task["turns"][0], model.call_args_list[0].args[0])
            self.assertIn(task["turns"][0], model.call_args_list[2].args[0])
            self.assertEqual(result["meta"]["tokens"], 18)

    def test_retry_only_invalid_grade(self):
        task = run.load_tasks(["potato-verify"], "smoke")[0]
        response = {"transcript": [], "tools": []}
        items = [
            dict(index=i + 1, passed=False, reason="未通过")
            for i in range(len(task["checks"]))
        ]
        with patch.object(
            run, "call_model", side_effect=[("{}",), (json.dumps({"checks": items}),)]
        ) as model:
            self.assertEqual(run.judge_checks(task, response), items)
            self.assertEqual(model.call_count, 2)

    def test_cli_connection_error(self):
        reply = SimpleNamespace(returncode=1, stdout="ECONNREFUSED")
        with patch.object(run.subprocess, "run", return_value=reply):
            with self.assertRaisesRegex(RuntimeError, "connection refused"):
                run.call_cli("test", Path.cwd())

    def test_trigger_cases_are_consistent(self):
        cases = json.loads((run.BENCH / "trigger" / "cases.json").read_text())
        positive = {(c["query"], c["skill"]) for c in cases if c["should_trigger"]}
        negative = {(c["query"], c["skill"]) for c in cases if not c["should_trigger"]}
        self.assertFalse(positive & negative)
        self.assertEqual(len(positive), len(set(q for q, _ in positive)))

    def test_repeat_report(self):
        tasks = run.load_tasks(["potato-verify"], "smoke")
        rows = [{"index": i, "passed": True, "reason": "ok"} for i in range(1, 5)]
        rubric = {str(i): 9 for i in range(1, 10) if i != 8}

        def model(prompt, *args, **kwargs):
            answer = rubric if "9 维 rubric" in prompt else {"checks": rows}
            return json.dumps(answer), [], {}, ["mock"]

        with (
            tempfile.TemporaryDirectory() as d,
            patch.object(run, "BENCH", Path(d)),
            patch.object(run, "HAS_TOOLS", False),
            patch.object(run, "load_tasks", return_value=tasks),
            patch.object(run, "call_model", model),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            run.cmd_bench(SimpleNamespace(mode="smoke", skills=None, repeat=2))
            result = next(Path(d).rglob("RESULTS.md")).read_text()
            self.assertIn("2/2", result)
            self.assertIn("1/1", result)
            self.assertIn("未知", result)
            folder = next(Path(d).rglob("RESULTS.md")).parent
            args = SimpleNamespace(
                mode="smoke", skills=None, repeat=2, resume=folder.name
            )
            with patch.object(
                run, "call_model", side_effect=AssertionError("unexpected model call")
            ):
                run.cmd_bench(args)
                with (
                    patch.object(run, "MODEL", "different-model"),
                    self.assertRaises(ValueError),
                ):
                    run.cmd_bench(args)

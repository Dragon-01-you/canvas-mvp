"""Offline checks. Never execute a candidate's code."""

import csv
import io
import json
import re
from collections import Counter


def parse_checks(data, size):
    rows = data.get("checks") if isinstance(data, dict) else None
    if not isinstance(rows, list) or len(rows) != size:
        raise ValueError("judge must return one result per check")
    ordered = {}
    for item in rows:
        if not isinstance(item, dict):
            raise ValueError("invalid judge item")
        i = item.get("index")
        if type(i) is not int or not 1 <= i <= size or i in ordered:
            raise ValueError("missing, duplicate or invalid check index")
        reason = item.get("reason")
        if (
            type(item.get("passed")) is not bool
            or not isinstance(reason, str)
            or not reason.strip()
        ):
            raise ValueError("judge must return a boolean and a reason")
        ordered[i] = item
    return [ordered[i] for i in range(1, size + 1)]


def total_score(scores, dim8):
    weights = {1: 7, 2: 12, 3: 12, 4: 6, 5: 18, 6: 4, 7: 12, 9: 6}
    if set(scores) != set(weights) or any(
        type(v) not in (int, float) or not 1 <= v <= 10 for v in scores.values()
    ):
        raise ValueError("invalid rubric dimensions")
    return round((sum(scores[d] * w for d, w in weights.items()) + dim8 * 23) / 10, 1)


def unique_object(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError("duplicate key")
    return dict(pairs)


def verify(kind, folder, answer):
    language = "csv" if kind == "csv" else "json"
    blocks = re.findall(
        r"^```" + language + r"[ \t]*\r?\n(.*?)^```[ \t]*\r?$",
        answer,
        re.M | re.S | re.I,
    )
    if len(blocks) != 1:
        return False, "需要唯一的 " + language + " 结果块"
    if kind == "csv":
        with (folder / "orders.csv").open(encoding="utf-8", newline="") as f:
            rows = list(csv.reader(f))
        expected = [rows[0], *map(list, dict.fromkeys(map(tuple, rows[1:])))]
        try:
            actual = list(csv.reader(io.StringIO(blocks[0]), strict=True))
        except csv.Error:
            return False, "CSV 格式错误"
    else:
        if kind == "errors":
            lines = (folder / "app.log").read_text(encoding="utf-8").splitlines()
            expected = dict(
                Counter(s.split(" ERROR ", 1)[1] for s in lines if " ERROR " in s)
            )
        elif kind == "count":
            expected = {
                "count": len(
                    json.loads((folder / "data.json").read_text(encoding="utf-8"))
                )
            }
        else:
            raise ValueError(kind)
        try:
            actual = json.loads(blocks[0], object_pairs_hook=unique_object)
        except ValueError:
            return False, "JSON 格式错误或键重复"
        if not isinstance(actual, dict) or any(
            type(x) is not int for x in actual.values()
        ):
            return False, "计数必须为整数"
    return actual == expected, f"期望 {expected!r}，实际 {actual!r}"


def pick(answer, names):
    value = answer.strip().strip("`").lstrip("/")
    if value.lower() in ("none", "无"):
        return "无"
    return value if value in names else "无效输出"

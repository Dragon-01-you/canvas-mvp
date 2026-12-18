#!/usr/bin/env python3
"""负向测试：逐项故意破坏仓库副本，validate.py 必须抓到。每种破坏都应被捕获。"""
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IGNORE = shutil.ignore_patterns("runs", "__pycache__", ".DS_Store")


def read(path):
    return path.read_text(encoding="utf-8")


def write(path, text):
    path.write_text(text, encoding="utf-8")


def break_frontmatter(repo):
    path = repo / "skills" / "potato-restate" / "SKILL.md"
    write(path, read(path).replace("name: potato-restate", "name: potato-wrong"))


def break_structure(repo):
    path = repo / "skills" / "potato-restate" / "SKILL.md"
    write(path, read(path).replace("## 可复制提示词", "## 原始提示"))


def break_policy(repo):
    path = repo / "skills" / "potato-reframe" / "SKILL.md"
    write(path, read(path).replace("disable-model-invocation: true", "disable-model-invocation: false"))


def break_provenance(repo):
    path = repo / "skills" / "potato-router" / "SKILL.md"
    write(path, read(path).split("## 来源")[0])


def break_trigger(repo):
    path = repo / "skills" / "potato-restate" / "SKILL.md"
    write(path, read(path).replace("/potato-restate", "/potato-missing"))


def break_readme_table(repo):
    path = repo / "README.md"
    kept = [
        line
        for line in read(path).splitlines()
        if "](skills/potato-plain-first/SKILL.md)" not in line
    ]
    write(path, "\n".join(kept) + "\n")


def break_links(repo):
    path = repo / "README.md"
    write(
        path,
        read(path).replace(
            "skills/potato-restate/SKILL.md", "skills/potato-does-not-exist/SKILL.md"
        ),
    )


def break_version(repo):
    path = repo / ".claude-plugin" / "marketplace.json"
    write(
        path,
        re.sub(r'"version":\s*"[^"]+"', '"version": "9.9.9"', read(path), count=1),
    )


def break_bench_coverage(repo):
    path = repo / "bench" / "tasks" / "potato-plain-first.json"
    path.unlink()


CASES = [
    ("frontmatter", break_frontmatter),
    ("structure", break_structure),
    ("structure", break_policy),
    ("structure", break_provenance),
    ("trigger-phrase", break_trigger),
    ("readme-table", break_readme_table),
    ("relative-links", break_links),
    ("bench-coverage", break_bench_coverage),
    ("version-tag", break_version),
]


def main():
    passed = 0
    for name, breaker in CASES:
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            shutil.copytree(ROOT, repo, ignore=IGNORE)
            breaker(repo)
            proc = subprocess.run(
                [sys.executable, str(repo / "scripts" / "validate.py"), "--only", name],
                capture_output=True,
                text=True,
            )
            if proc.returncode != 0:
                passed += 1
                print(f"OK   {name} ({breaker.__name__}): breakage caught")
            else:
                print(f"FAIL {name}: breakage NOT caught")
                print(proc.stdout)
    print(f"\n{passed}/{len(CASES)} negative cases caught")
    return 0 if passed == len(CASES) else 1


if __name__ == "__main__":
    sys.exit(main())

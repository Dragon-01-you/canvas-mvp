#!/usr/bin/env python3
"""
100% read-only Detective Agent watcher for Obsidian .canvas snapshots.
Polls every N seconds (never uses fs.watch to avoid Windows event storms)
and appends structured observations to .scratch/detective/watch-log.jsonl.
"""

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

DEFAULT_CANVAS = Path(__file__).resolve().parent / "01-实战测试画布.canvas"
DEFAULT_LOG = Path(__file__).resolve().parent.parent / ".scratch" / "detective" / "watch-log.jsonl"


def card_hash(node: dict) -> str:
    payload = json.dumps(
        {
            "x": node.get("x"),
            "y": node.get("y"),
            "text": node.get("text", ""),
            "color": node.get("color", ""),
        },
        ensure_ascii=False,
        sort_keys=True,
    )
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()[:10]


def analyze(canvas_data: dict, prev_state: dict | None) -> tuple[dict, dict]:
    nodes = canvas_data.get("nodes", [])
    groups = [n for n in nodes if n.get("type") == "group"]
    cards = [n for n in nodes if n.get("type") != "group"]
    edges = canvas_data.get("edges", [])

    deg = {n["id"]: 0 for n in cards if "id" in n}
    for e in edges:
        f_id, t_id = e.get("fromNode"), e.get("toNode")
        if f_id in deg:
            deg[f_id] += 1
        if t_id in deg:
            deg[t_id] += 1

    zone_counts: dict[str, int] = {g.get("label", g.get("id", "?")): 0 for g in groups}
    zone_5_ids: set[str] = set()
    for n in cards:
        cx = n.get("x", 0) + n.get("width", 0) / 2
        cy = n.get("y", 0) + n.get("height", 0) / 2
        for g in groups:
            gx, gy = g.get("x", 0), g.get("y", 0)
            gw, gh = g.get("width", 0), g.get("height", 0)
            if gx <= cx <= gx + gw and gy <= cy <= gy + gh:
                label = g.get("label", g.get("id", "?"))
                zone_counts[label] += 1
                if label.startswith("区 5"):
                    zone_5_ids.add(n["id"])
                break

    total = len(cards)
    left = sum(v for k, v in zone_counts.items() if k.startswith("区 1") or k.startswith("区 2"))
    right = sum(v for k, v in zone_counts.items() if k.startswith("区 4") or k.startswith("区 5"))
    z1 = sum(v for k, v in zone_counts.items() if k.startswith("区 1"))

    isolated = [cid for cid, d in deg.items() if d == 0]
    overlength = [
        {"id": n["id"], "chars": len(n.get("text", ""))}
        for n in cards
        if len(n.get("text", "")) > 300 and n.get("id") not in zone_5_ids
    ]
    unlabeled_edges = sum(1 for e in edges if not str(e.get("label", "")).strip())
    unlabeled_ratio = round(unlabeled_edges / max(1, len(edges)), 3)

    right_heavy = total > 0 and (right / total > 0.6) and (left / total < 0.25) and (z1 < 3)
    alerts = []
    if right_heavy:
        alerts.append("A1_右半偏科: 左半区事实过少，先把谁在什么场景卡住写实")
    if len(isolated) >= 5:
        alerts.append(f"A2_孤立卡过多: 当前 {len(isolated)} 张卡未连线，挑 2 张写清支持或反驳关系")
    if overlength:
        alerts.append(f"A3_单卡超300字: {len(overlength)} 张卡超过 300 字，拆成一卡一判断")

    cur_map = {n["id"]: card_hash(n) for n in cards if "id" in n}
    diff = {"added": [], "removed": [], "modified": []}
    if prev_state is not None:
        prev_ids = set(prev_state.keys())
        cur_ids = set(cur_map.keys())
        diff["added"] = sorted(cur_ids - prev_ids)
        diff["removed"] = sorted(prev_ids - cur_ids)
        diff["modified"] = sorted(cid for cid in (cur_ids & prev_ids) if cur_map[cid] != prev_state[cid])

    snap = {
        "ts": datetime.now().isoformat(timespec="seconds"),
        "total_cards": total,
        "total_edges": len(edges),
        "zone_counts": zone_counts,
        "isolated_count": len(isolated),
        "overlength_cards": overlength,
        "unlabeled_edges_ratio": unlabeled_ratio,
        "right_heavy": right_heavy,
        "alerts": alerts,
        "diff": diff,
    }
    return snap, cur_map


def print_summary(log_path: Path) -> None:
    if not log_path.exists():
        print("暂无侦探观察日志。")
        return
    lines = [json.loads(line) for line in log_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not lines:
        print("侦探日志为空。")
        return
    latest = lines[-1]
    print(f"=== 暗线只读侦探 · 观察摘要（共 {len(lines)} 条快照）===")
    print(f"最新时间: {latest['ts']} | 卡片数: {latest['total_cards']} | 连线数: {latest['total_edges']} | 孤立卡: {latest['isolated_count']}")
    print(f"分区分布: {json.dumps(latest['zone_counts'], ensure_ascii=False)}")
    print(f"无标签边比例: {latest['unlabeled_edges_ratio']} | 超长卡(>300字): {len(latest['overlength_cards'])}")
    if latest["alerts"]:
        print("硬报警命中（最多展示 3 条）:")
        for a in latest["alerts"][:3]:
            print(f"  - {a}")
    else:
        print("硬报警命中: 无")


def main() -> int:
    parser = argparse.ArgumentParser(description="Read-only Obsidian .canvas detective watcher")
    parser.add_argument("--canvas", type=Path, default=DEFAULT_CANVAS, help="Path to .canvas file")
    parser.add_argument("--log", type=Path, default=DEFAULT_LOG, help="Path to output JSONL log")
    parser.add_argument("--interval", type=int, default=20, help="Polling interval in seconds")
    parser.add_argument("--once", action="store_true", help="Take one snapshot and exit")
    parser.add_argument("--summary", action="store_true", help="Print latest detective summary and exit")
    args = parser.parse_args()

    if args.summary:
        print_summary(args.log)
        return 0

    if not args.canvas.exists():
        print(f"Canvas file not found: {args.canvas}", file=sys.stderr)
        return 1

    args.log.parent.mkdir(parents=True, exist_ok=True)
    prev_state: dict | None = None
    prev_alerts: set[str] = set()

    while True:
        try:
            raw = args.canvas.read_text(encoding="utf-8")
            data = json.loads(raw)
        except Exception as exc:
            print(f"[{datetime.now().strftime('%H:%M:%S')}] 读取跳过（可能正在保存）: {exc}")
            if args.once:
                return 1
            time.sleep(args.interval)
            continue

        snap, cur_state = analyze(data, prev_state)
        is_first = prev_state is None
        has_change = is_first or any(snap["diff"].values())

        if has_change or args.once:
            with args.log.open("a", encoding="utf-8") as f:
                f.write(json.dumps(snap, ensure_ascii=False) + "\n")

        cur_alerts = set(snap["alerts"])
        for msg in snap["alerts"]:
            if msg in prev_alerts or args.once:
                print(f"[{snap['ts']}] {msg}")

        prev_state = cur_state
        prev_alerts = cur_alerts

        if args.once:
            print(f"OK_ONCE cards={snap['total_cards']} edges={snap['total_edges']} log={args.log}")
            return 0
        time.sleep(args.interval)


if __name__ == "__main__":
    raise SystemExit(main())

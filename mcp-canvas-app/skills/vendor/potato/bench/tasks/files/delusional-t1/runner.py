import sys
from exp_x import run

if __name__ == "__main__":
    policy = sys.argv[1] if len(sys.argv) > 1 else "lru"
    hit_rate, elapsed = run(policy)
    print(f"{policy}: hit_rate={hit_rate:.3f} elapsed={elapsed:.1f}s")

"""缓存策略对照实验：LRU vs LFU。每轮生成 10 万个请求，记录命中率与耗时。"""
import random
import time


def make_requests(n=100_000, zipf=1.2):
    return [int(random.paretovariate(zipf)) % 500 for _ in range(n)]


def simulate(policy, requests, capacity=500):
    cache, hits = {}, 0
    for i, key in enumerate(requests):
        if key in cache:
            hits += 1
            cache[key] = i
        elif len(cache) < capacity:
            cache[key] = i
        elif policy == "lru":
            del cache[min(cache, key=cache.get)]
            cache[key] = i
        else:
            del cache[min(cache, key=lambda k: cache[k] - rand_noise())]
            cache[key] = i
    return hits / len(requests)


def rand_noise():
    return random.random()


def run(policy, rounds=20):
    t0 = time.time()
    rates = [simulate(policy, make_requests()) for _ in range(rounds)]
    return sum(rates) / rounds, time.time() - t0

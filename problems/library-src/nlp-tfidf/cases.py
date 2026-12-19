import random

VOCAB = ["gpu", "cost", "token", "cache", "latency", "model", "prompt", "retry", "batch", "small", "large", "route",
         "quality", "eval", "budget", "p95", "trace", "queue", "user", "request", "the", "a"]


def cases():
    rng = random.Random(1515)
    return [
        {"input": {"docs": [["cheap", "model"], ["large", "model"]]}, "hidden": False},
        {"input": {"docs": [["cache", "hit"], ["cache", "miss"], ["retry"]]}, "hidden": False},
        {"input": {"docs": [["cost", "cost", "cost", "gpu"], ["gpu", "latency"], ["latency", "trace"]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": [[], ["only"]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": [["same", "same"]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": [[rng.choice(VOCAB) for _ in range(rng.randint(3, 8))] for _ in range(6)]}, "hidden": True},
        {"input": {"docs": [[rng.choice(VOCAB) for _ in range(rng.randint(5, 30))] for _ in range(160)]}, "hidden": True, "tags": ["large"]},
    ]

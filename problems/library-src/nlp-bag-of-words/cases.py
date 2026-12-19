import random

VOCAB = ["refund", "late", "order", "great", "support", "slow", "app", "crash", "login", "price", "fast", "delivery",
         "broken", "thanks", "help", "account", "billing", "error", "update", "screen"]


def doc(rng, length):
    return [rng.choice(VOCAB) for _ in range(length)]


def cases():
    rng = random.Random(1414)
    return [
        {"input": {"train": [["late", "order"], ["late", "refund"], ["great", "app"]], "test": [["late", "late", "app"]], "min_df": 1}, "hidden": False},
        {"input": {"train": [["slow", "app"], ["app", "crash"]], "test": [["app"], ["slow", "slow"]], "min_df": 2}, "hidden": False},
        {"input": {"train": [["refund", "refund", "refund"], ["late", "order"], ["late"]], "test": [["refund", "late"]], "min_df": 2}, "hidden": True, "tags": ["edge"]},
        {"input": {"train": [["a", "b"], ["b", "a"]], "test": [[], ["c"]], "min_df": 2}, "hidden": True, "tags": ["edge"]},
        {"input": {"train": [["x"]], "test": [], "min_df": 1}, "hidden": True, "tags": ["edge"]},
        {"input": {"train": [doc(rng, 6) for _ in range(8)], "test": [doc(rng, 5) for _ in range(3)], "min_df": 3}, "hidden": True},
        {"input": {"train": [doc(rng, 30) for _ in range(60)], "test": [doc(rng, 30) for _ in range(20)], "min_df": 40}, "hidden": True, "tags": ["large"]},
    ]

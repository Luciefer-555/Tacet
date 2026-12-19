import random

VOCAB = ["to", "be", "or", "not", "the", "model", "learns", "a", "b", "c"]


def cases():
    rng = random.Random(1313)
    big = [rng.choice(VOCAB) for _ in range(3500)]
    return [
        {"input": {"tokens": ["to", "be", "or", "not", "to", "be"], "n": 2, "pad": False, "top": 3}, "hidden": False},
        {"input": {"tokens": ["a", "b", "a", "b", "a"], "n": 1, "pad": True, "top": 5}, "hidden": False},
        {"input": {"tokens": ["to", "be", "or", "not", "to", "be"], "n": 2, "pad": True, "top": 10}, "hidden": True},
        {"input": {"tokens": ["a"], "n": 3, "pad": False, "top": 2}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": [], "n": 2, "pad": True, "top": 3}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": ["x", "y"], "n": 3, "pad": True, "top": 10}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": ["b", "a", "c", "a"], "n": 1, "pad": False, "top": 2}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": big, "n": 3, "pad": True, "top": 15}, "hidden": True, "tags": ["large"]},
    ]

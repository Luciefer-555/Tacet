import random


def cases():
    rng = random.Random(404)
    big = [[round(rng.uniform(-3000, 3000), 1) for _ in range(40)] for _ in range(60)]
    return [
        {"input": {"logits": [[1.0, 2.0, 3.0], [0.0, 0.0]]}, "hidden": False},
        {"input": {"logits": [[-1.0, 1.0]]}, "hidden": False},
        {"input": {"logits": [[1000.0, 1001.0, 1002.0]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"logits": [[-1000.0, -1000.0]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"logits": [[7.5]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"logits": [[0.0, -800.0, 800.0], [5.0, 5.0, 5.0, 5.0]]}, "hidden": True, "tags": ["edge"]},
        {"input": {"logits": big}, "hidden": True, "tags": ["large"]},
    ]

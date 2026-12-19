import random


def cases():
    rng = random.Random(606)
    weights = [[round(rng.uniform(-2, 2), 3) for _ in range(50)] for _ in range(60)]
    weights[3][4] = 0.0
    biases = [round(rng.uniform(-1, 1), 3) for _ in range(50)]
    return [
        {"input": {"weights": [[0.5, -1.0], [2.0, 0.0]], "biases": [0.0, 0.0], "l1": 0.01, "l2": 0.1}, "hidden": False},
        {"input": {"weights": [[1.0, -1.0, 3.0]], "biases": [0.0, 0.0, 0.0], "l1": 0.5, "l2": 0.0}, "hidden": False},
        {"input": {"weights": [[0.5, -1.0], [2.0, 0.0]], "biases": [3.0, -4.0], "l1": 0.01, "l2": 0.1}, "hidden": True},
        {"input": {"weights": [[0.0, 0.0]], "biases": [1.0, 1.0], "l1": 1.0, "l2": 1.0}, "hidden": True, "tags": ["edge"]},
        {"input": {"weights": [[2.0]], "biases": [5.0], "l1": 0.0, "l2": 0.0}, "hidden": True, "tags": ["edge"]},
        {"input": {"weights": [[-0.25, 0.25]], "biases": [-9.0], "l1": 0.0, "l2": 2.0}, "hidden": True, "tags": ["edge"]},
        {"input": {"weights": weights, "biases": biases, "l1": 0.001, "l2": 0.01}, "hidden": True, "tags": ["large"]},
    ]

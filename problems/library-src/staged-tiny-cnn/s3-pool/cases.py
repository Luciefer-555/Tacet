import random


def grid(rng, rows, cols, low=-5, high=5):
    return [[rng.randint(low, high) for _ in range(cols)] for _ in range(rows)]


def stack(rng, channels, rows, cols, low=-5, high=5):
    return [grid(rng, rows, cols, low, high) for _ in range(channels)]


def cases():
    rng = random.Random(1803)
    return [
        {"input": {"x": [[1, 3, 2, 0], [4, 2, 1, 5], [0, 1, 7, 2], [3, 3, 1, 1]], "size": 2, "stride": 2, "mode": "max"}, "hidden": False},
        {"input": {"x": [[1, 3, 2, 0], [4, 2, 1, 5], [0, 1, 7, 2], [3, 3, 1, 1]], "size": 2, "stride": 2, "mode": "avg"}, "hidden": False},
        {"input": {"x": grid(rng, 5, 5), "size": 2, "stride": 2, "mode": "max"}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": grid(rng, 7, 6), "size": 3, "stride": 2, "mode": "avg"}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": grid(rng, 4, 4), "size": 3, "stride": 1, "mode": "max"}, "hidden": True},
        {"input": {"x": [[-5, -2], [-7, -1]], "size": 2, "stride": 3, "mode": "max"}, "hidden": True, "tags": ["edge"]},
        {"input": {"x": grid(rng, 59, 59), "size": 2, "stride": 2, "mode": "max"}, "hidden": True, "tags": ["large"]},
    ]

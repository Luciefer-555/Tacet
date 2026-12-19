import random


def grid(rng, rows, cols, low=-5, high=5):
    return [[rng.randint(low, high) for _ in range(cols)] for _ in range(rows)]


def stack(rng, channels, rows, cols, low=-5, high=5):
    return [grid(rng, rows, cols, low, high) for _ in range(channels)]


def cases():
    rng = random.Random(1802)
    return [
        {"input": {"image": [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16]], "kernel": [[1, 0], [0, -1]], "pad": 0, "stride": 2}, "hidden": False},
        {"input": {"image": [[1, 2], [3, 4]], "kernel": [[1, 1], [1, 1]], "pad": 1, "stride": 1}, "hidden": False},
        {"input": {"image": grid(rng, 5, 5), "kernel": grid(rng, 3, 3, -2, 2), "pad": 1, "stride": 2}, "hidden": True},
        {"input": {"image": grid(rng, 3, 3), "kernel": grid(rng, 3, 3, -2, 2), "pad": 0, "stride": 5}, "hidden": True, "tags": ["edge"]},
        {"input": {"image": [[7]], "kernel": [[1, 2, 3], [4, 5, 6], [7, 8, 9]], "pad": 1, "stride": 1}, "hidden": True, "tags": ["edge"]},
        {"input": {"image": grid(rng, 4, 7), "kernel": grid(rng, 2, 3, -2, 2), "pad": 2, "stride": 3}, "hidden": True, "tags": ["edge"]},
        {"input": {"image": grid(rng, 40, 40), "kernel": grid(rng, 3, 3, -2, 2), "pad": 1, "stride": 1}, "hidden": True, "tags": ["large"]},
    ]

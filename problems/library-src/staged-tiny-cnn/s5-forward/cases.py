import random


def grid(rng, rows, cols, low=-5, high=5):
    return [[rng.randint(low, high) for _ in range(cols)] for _ in range(rows)]


def stack(rng, channels, rows, cols, low=-5, high=5):
    return [grid(rng, rows, cols, low, high) for _ in range(channels)]


def network(rng, channels, size, filters, k, pad, classes):
    conv_size = size + 2 * pad - k + 1
    pooled = (conv_size - 2) // 2 + 1
    flat = filters * pooled * pooled
    return {
        "image": stack(rng, channels, size, size, 0, 9),
        "filters": [stack(rng, channels, k, k, -2, 2) for _ in range(filters)],
        "biases": [rng.randint(-3, 3) for _ in range(filters)],
        "pad": pad,
        "dense": [[round(rng.uniform(-0.5, 0.5), 2) for _ in range(classes)] for _ in range(flat)],
        "dense_bias": [round(rng.uniform(-1, 1), 2) for _ in range(classes)],
    }


def cases():
    rng = random.Random(1805)
    tie = network(rng, 1, 4, 1, 3, 0, 3)
    tie["dense"] = [[0.0, 0.0, 0.0]]
    tie["dense_bias"] = [0.5, 0.5, 0.1]
    return [
        {"input": network(rng, 1, 4, 1, 3, 1, 2), "hidden": False},
        {"input": network(rng, 1, 6, 2, 3, 0, 3), "hidden": False},
        {"input": network(rng, 3, 6, 2, 3, 1, 3), "hidden": True},
        {"input": network(rng, 2, 5, 3, 2, 0, 2), "hidden": True},
        {"input": tie, "hidden": True, "tags": ["edge"]},
        {"input": network(rng, 2, 3, 1, 3, 1, 1), "hidden": True, "tags": ["edge"]},
        {"input": network(rng, 3, 14, 4, 3, 1, 3), "hidden": True, "tags": ["large"]},
    ]

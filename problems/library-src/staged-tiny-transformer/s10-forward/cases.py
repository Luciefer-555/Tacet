import random

SMALL = ["<pad>", "<unk>", "good", "bad"]
VOCAB = ["<pad>", "<unk>", "the", "a", "film", "plot", "acting", "was", "is", "very", "not", "good", "great", "bad", "dull", "fun", ".", "!"]


def matrix(rng, rows, cols, scale=1.0):
    return [[round(rng.uniform(-scale, scale), 2) for _ in range(cols)] for _ in range(rows)]


def vector(rng, size, low=-0.5, high=0.5):
    return [round(rng.uniform(low, high), 2) for _ in range(size)]


def layer(rng, d, f):
    params = {name: matrix(rng, d, d, 0.8) for name in ("Wq", "Wk", "Wv", "Wo")}
    params.update({
        "W1": matrix(rng, d, f, 0.8), "b1": vector(rng, f), "W2": matrix(rng, f, d, 0.8), "b2": vector(rng, d),
        "gamma1": vector(rng, d, 0.5, 1.5), "beta1": vector(rng, d), "gamma2": vector(rng, d, 0.5, 1.5), "beta2": vector(rng, d),
    })
    return params


def model(rng, vocab, max_len, d, heads, f, layers, classes):
    return {
        "vocab": vocab, "max_len": max_len, "table": matrix(rng, len(vocab), d), "heads": heads,
        "layers": [layer(rng, d, f) for _ in range(layers)], "Wc": matrix(rng, d, classes), "bc": vector(rng, classes),
    }


def review(rng, words):
    return " ".join(rng.choice(VOCAB[2:] + ["movie", "ok"]) for _ in range(words))


def cases():
    rng = random.Random(1910)
    tiny = {"vocab": SMALL, "max_len": 1, "table": [[1, 0], [0, 0], [0, 1], [1, 0]], "heads": 1, "layers": [], "Wc": [[2, 0], [0, 1]], "bc": [0, 0]}
    medium = model(rng, VOCAB, 6, 4, 2, 8, 1, 2)
    two_layer = model(rng, VOCAB, 8, 4, 2, 8, 2, 3)
    large = model(rng, VOCAB, 12, 8, 2, 16, 2, 3)
    return [
        {"input": {"model": tiny, "labels": ["neg", "pos"], "texts": ["good", "bad"]}, "hidden": False},
        {"input": {"model": medium, "labels": ["neg", "pos"], "texts": ["the film was very good !", "the plot is not fun ."]}, "hidden": False},
        {"input": {"model": medium, "labels": ["neg", "pos"], "texts": ["great acting", "a dull film"]}, "hidden": True},
        {"input": {"model": two_layer, "labels": ["neg", "mixed", "pos"], "texts": ["The plot was dull but the acting was great!", "fun"]}, "hidden": True},
        {"input": {"model": medium, "labels": ["neg", "pos"], "texts": ["", "!!!!!!!!"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"model": two_layer, "labels": ["neg", "mixed", "pos"], "texts": ["zebra quantum", "very very very very very very very very very very"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"model": large, "labels": ["neg", "mixed", "pos"], "texts": [review(rng, rng.randint(1, 16)) for _ in range(30)]}, "hidden": True, "tags": ["large"]},
    ]

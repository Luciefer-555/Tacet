import random

SMALL = ["<pad>", "<unk>", "the", "cat", "sat"]
VOCAB = ["<pad>", "<unk>", "the", "a", "cat", "dog", "sat", "ran", "on", "mat", ".", "!"]


def table(rng, rows, d):
    return [[round(rng.uniform(-1, 1), 3) for _ in range(d)] for _ in range(rows)]


def big_vocab(rng, size):
    words = set()
    while len(words) < size:
        words.add("".join(rng.choice("abcdefghijklmnop") for _ in range(rng.randint(2, 6))))
    return ["<pad>", "<unk>"] + sorted(words)


def cases():
    rng = random.Random(1902)
    vocab = big_vocab(rng, 120)
    text = " ".join(rng.choice(vocab[2:]) for _ in range(30))
    return [
        {"input": {"vocab": SMALL, "max_len": 3, "text": "the cat sat", "table": [[0.5, -0.5], [0.1, 0.2], [1, 0], [0, 1], [0.25, 0.75]]}, "hidden": False},
        {"input": {"vocab": VOCAB, "max_len": 6, "text": "a dog ran.", "table": table(rng, len(VOCAB), 4)}, "hidden": False},
        {"input": {"vocab": VOCAB, "max_len": 8, "text": "The cat sat on the mat!", "table": table(rng, len(VOCAB), 4)}, "hidden": True},
        {"input": {"vocab": VOCAB, "max_len": 5, "text": "the bird sat", "table": table(rng, len(VOCAB), 3)}, "hidden": True},
        {"input": {"vocab": VOCAB, "max_len": 3, "text": "", "table": table(rng, len(VOCAB), 4)}, "hidden": True, "tags": ["edge"]},
        {"input": {"vocab": VOCAB, "max_len": 4, "text": "cat dog", "table": table(rng, len(VOCAB), 1)}, "hidden": True, "tags": ["edge"]},
        {"input": {"vocab": vocab, "max_len": 32, "text": text, "table": table(rng, len(vocab), 8)}, "hidden": True, "tags": ["large"]},
    ]

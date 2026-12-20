import random

VOCAB = ["<pad>", "<unk>", "the", "a", "cat", "dog", "sat", "ran", "on", "mat", "rug", "and", "is", "big", ".", ",", "!", "?", "'", "t", "don", "2"]


def big_vocab(rng, size):
    words = set()
    while len(words) < size:
        words.add("".join(rng.choice("abcdefghijklmnop") for _ in range(rng.randint(2, 6))))
    return ["<pad>", "<unk>"] + sorted(words) + [".", ",", "!", "?"]


def sentence(rng, vocab, words):
    out = []
    for _ in range(words):
        word = rng.choice(vocab[2:]) if rng.random() < 0.8 else "zz" + str(rng.randint(0, 99))
        out.append(word.upper() if rng.random() < 0.2 else word.capitalize() if rng.random() < 0.2 else word)
    return " ".join(out)


def cases():
    rng = random.Random(1901)
    vocab = big_vocab(rng, 260)
    return [
        {"input": {"vocab": VOCAB, "max_len": 8, "texts": ["the cat sat on the mat."]}, "hidden": False},
        {"input": {"vocab": VOCAB, "max_len": 6, "texts": ["a dog ran!", "the cat is big, the dog is big."]}, "hidden": False},
        {"input": {"vocab": VOCAB, "max_len": 8, "texts": ["The Cat SAT on the Mat."]}, "hidden": True},
        {"input": {"vocab": VOCAB, "max_len": 10, "texts": ["don't stop!", "the bird sat on 2 rugs?"]}, "hidden": True},
        {"input": {"vocab": VOCAB, "max_len": 4, "texts": ["", "   ", "?!"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"vocab": VOCAB, "max_len": 3, "texts": ["Dog and cat and dog and cat"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"vocab": VOCAB, "max_len": 7, "texts": ["cat,dog!mat", "A\tdog\nran"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"vocab": vocab, "max_len": 24, "texts": [sentence(rng, vocab, rng.randint(5, 30)) for _ in range(40)]}, "hidden": True, "tags": ["large"]},
    ]

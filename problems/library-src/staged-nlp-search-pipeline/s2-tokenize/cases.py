import random

PIECES = ["dog's", "'quoted'", "don't", "o'clock", "''", "'s", "James'", "it’s", "cats", "Hello", "world", "rock'n'roll",
          "café", "x", "'", "o''", "Tom's", "ends'", "data", "42"]


def text(rng, words):
    return " ".join(rng.choice(PIECES) + rng.choice(["", ",", "!", "."]) for _ in range(words))


def cases():
    rng = random.Random(2002)
    return [
        {"input": {"texts": ["The quick brown fox.", "Search engines rank documents!"]}, "hidden": False},
        {"input": {"texts": ["'Hello,' she said."]}, "hidden": False},
        {"input": {"texts": ["The dog's bone isn't Tom's.", "James' cats don't care"]}, "hidden": True},
        {"input": {"texts": ["It’s Zoë’s 'café'", "rock 'n' roll at 9 o'clock"]}, "hidden": True},
        {"input": {"texts": ["", "'' ' '''", "'s 's"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"texts": ["a", "x's's", "'''word'''"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"texts": [text(rng, rng.randint(3, 20)) for _ in range(90)]}, "hidden": True, "tags": ["large"]},
    ]

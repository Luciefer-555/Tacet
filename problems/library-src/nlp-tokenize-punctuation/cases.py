import random

WORDS = ["the", "model", "don't", "can't", "3.14", "1,000", "price", "rose", "o'clock", "TACET", "loss", "fell", "x_1", "data", "café", "naïve", "42"]
PUNCT = [",", ".", "!", "?", ";", ":", "...", "(", ")", "-", "'", "\""]


def cases():
    rng = random.Random(1010)
    parts = []
    while sum(len(p) + 1 for p in parts) < 20000:
        parts.append(rng.choice(WORDS))
        if rng.random() < 0.3:
            parts[-1] += rng.choice(PUNCT)
    return [
        {"input": {"text": "Hello, world!"}, "hidden": False},
        {"input": {"text": "Loss fell (again) today."}, "hidden": False},
        {"input": {"text": ""}, "hidden": False, "tags": ["edge"]},
        {"input": {"text": "I don't know; it's 3.14 or 1,000."}, "hidden": True},
        {"input": {"text": "Wait... 'quoted' x_1 rock'n'roll 5.x 2,a"}, "hidden": True, "tags": ["edge"]},
        {"input": {"text": "   \n\t  "}, "hidden": True, "tags": ["edge"]},
        {"input": {"text": "café naïve, 10.5%"}, "hidden": True, "tags": ["edge"]},
        {"input": {"text": " ".join(parts)}, "hidden": True, "tags": ["large"]},
    ]

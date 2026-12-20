import random

PIECES = ["Café", "crème", "brûlée", "naïve", "résumé", "Zoë", "façade", "it’s", "don't", "rock'n'roll", "U.S.A.", "e-mail",
          "50%", "#1", "über", "Ångström", "piñata", "hello", "WORLD", "data", "x2", "(test)", "a&b", "...", "jalapeño"]


def text(rng, words):
    return rng.choice(["", " ", "\t"]) + " ".join(rng.choice(PIECES) + rng.choice(["", ",", "!", " -", "?"]) for _ in range(words))


def cases():
    rng = random.Random(2001)
    return [
        {"input": {"texts": ["Hello,   World!", "It's 9 o'clock... (or later)"]}, "hidden": False},
        {"input": {"texts": ["Search-engine BASICS: tokens & terms"]}, "hidden": False},
        {"input": {"texts": ["Café crème, brûlée!", "A naïve résumé"]}, "hidden": True},
        {"input": {"texts": ["It’s Zoë’s piñata", "ÀÉÎÕÜ ÇÑ"]}, "hidden": True},
        {"input": {"texts": ["", "   ", "?!.,;:"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"texts": ["tabs\tand\nnewlines\r\nhere", "under_score x²"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"texts": [text(rng, rng.randint(3, 15)) for _ in range(90)]}, "hidden": True, "tags": ["large"]},
    ]

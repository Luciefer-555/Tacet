import random

STOP = ["the", "a", "an", "of", "and", "is", "it", "to", "in", "not", "no", "was", "this", "that"]
VOCAB = ["The", "movie", "was", "NOT", "good", "it", "is", "a", "Masterpiece", "of", "boredom", "and", "No", "plot",
         "This", "actor", "to", "In", "fact", "great", "the", "not", "no", "acting", "That"]


def cases():
    rng = random.Random(1212)
    return [
        {"input": {"tokens": ["the", "movie", "was", "not", "good"], "stopwords": STOP, "keep": ["not", "no"]}, "hidden": False},
        {"input": {"tokens": ["a", "plot", "of", "no", "value"], "stopwords": STOP, "keep": []}, "hidden": False},
        {"input": {"tokens": ["The", "movie", "was", "NOT", "good"], "stopwords": STOP, "keep": ["not", "no"]}, "hidden": True},
        {"input": {"tokens": [], "stopwords": STOP, "keep": ["not"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": ["the", "end"], "stopwords": [], "keep": []}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": ["The", "THE", "the"], "stopwords": ["The"], "keep": []}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": ["Not", "this", "again"], "stopwords": ["NOT", "this"], "keep": ["Not"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"tokens": [rng.choice(VOCAB) for _ in range(2500)], "stopwords": STOP, "keep": ["not", "no"]}, "hidden": True, "tags": ["large"]},
    ]

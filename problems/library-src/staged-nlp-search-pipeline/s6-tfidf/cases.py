import random

STOP = ["the", "a", "an", "and", "of", "to", "in", "is", "on", "for", "with", "at"]
WORDS = ["search", "searching", "engine", "engines", "rank", "ranking", "ranked", "document", "documents", "query",
         "queries", "term", "terms", "index", "indexed", "vector", "vectors", "cosine", "weight", "weights", "fast",
         "faster", "word", "words", "stem", "stemming", "token", "tokens", "match", "matched", "cats", "dogs", "birds",
         "sing", "singing", "chase", "chased", "running", "jumps", "garden", "flowers", "rain", "the", "a", "of", "to"]


def corpus(rng, docs, low, high):
    return [" ".join(rng.choice(WORDS) for _ in range(rng.randint(low, high))) for _ in range(docs)]


def cases():
    rng = random.Random(2006)
    return [
        {"input": {"docs": ["red apples", "green pears"], "stopwords": STOP, "min_df": 1, "max_size": 10, "queries": ["apples and pears"]}, "hidden": False},
        {"input": {"docs": ["The cat sat on the mat", "A dog chased the cats", "Dogs and cats"], "stopwords": STOP, "min_df": 1, "max_size": 10, "queries": ["cat and dog"]}, "hidden": False},
        {"input": {"docs": ["search engines rank documents", "ranking documents by terms", "documents"], "stopwords": STOP, "min_df": 1, "max_size": 10, "queries": ["rank documents"]}, "hidden": True},
        {"input": {"docs": corpus(rng, 7, 4, 12), "stopwords": STOP, "min_df": 2, "max_size": 9, "queries": corpus(rng, 3, 2, 8)}, "hidden": True},
        {"input": {"docs": ["", "the of and", "cats"], "stopwords": STOP, "min_df": 1, "max_size": 5, "queries": ["zebra", ""]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": ["cats", "cats", "cats dogs"], "stopwords": [], "min_df": 1, "max_size": 5, "queries": ["cats cats dogs"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": corpus(rng, 90, 4, 12), "stopwords": STOP, "min_df": 2, "max_size": 20, "queries": corpus(rng, 10, 2, 8)}, "hidden": True, "tags": ["large"]},
    ]

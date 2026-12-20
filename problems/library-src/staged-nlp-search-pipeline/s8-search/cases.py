import random

STOP = ["the", "a", "an", "and", "of", "to", "in", "is", "on", "for", "with", "at"]
WORDS = ["search", "searching", "engine", "engines", "rank", "ranking", "ranked", "document", "documents", "query",
         "queries", "term", "terms", "index", "indexed", "vector", "vectors", "cosine", "weight", "weights", "fast",
         "faster", "word", "words", "stem", "stemming", "token", "tokens", "match", "matched", "cats", "dogs", "birds",
         "sing", "singing", "chase", "chased", "running", "jumps", "garden", "flowers", "rain", "the", "a", "of", "to"]


def corpus(rng, docs, low, high):
    return [" ".join(rng.choice(WORDS) for _ in range(rng.randint(low, high))) for _ in range(docs)]


def cases():
    rng = random.Random(2008)
    return [
        {"input": {"docs": ["cats chase mice", "dogs chase cats daily", "birds sing songs"], "stopwords": STOP, "min_df": 1, "max_size": 20, "top": 3, "queries": ["cats", "singing"]}, "hidden": False},
        {"input": {"docs": ["search engines rank documents", "ranking documents by terms", "fast search", "rain in the garden"], "stopwords": STOP, "min_df": 1, "max_size": 20, "top": 2, "queries": ["search documents", "garden flowers"]}, "hidden": False},
        {"input": {"docs": ["dogs bark", "cats purr", "dogs bark", "dogs bark loudly"], "stopwords": STOP, "min_df": 1, "max_size": 20, "top": 3, "queries": ["dogs bark"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": corpus(rng, 8, 4, 12), "stopwords": STOP, "min_df": 2, "max_size": 10, "top": 4, "queries": corpus(rng, 3, 2, 6)}, "hidden": True},
        {"input": {"docs": ["cats", "dogs"], "stopwords": STOP, "min_df": 1, "max_size": 5, "top": 5, "queries": ["zebra", "", "the"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": ["same words here", "same words here", "same words here"], "stopwords": [], "min_df": 1, "max_size": 5, "top": 2, "queries": ["words"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": corpus(rng, 100, 4, 12), "stopwords": STOP, "min_df": 2, "max_size": 25, "top": 5, "queries": corpus(rng, 12, 1, 6) + ["zebra"]}, "hidden": True, "tags": ["large"]},
    ]

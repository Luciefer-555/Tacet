import random

STOP = ["the", "a", "an", "and", "of", "to", "in", "is", "on", "for", "with", "at"]
WORDS = ["search", "searching", "engine", "engines", "rank", "ranking", "ranked", "document", "documents", "query",
         "queries", "term", "terms", "index", "indexed", "vector", "vectors", "cosine", "weight", "weights", "fast",
         "faster", "word", "words", "stem", "stemming", "token", "tokens", "match", "matched", "cats", "dogs", "birds",
         "sing", "singing", "chase", "chased", "running", "jumps", "garden", "flowers", "rain", "the", "a", "of", "to"]


def corpus(rng, docs, low, high):
    return [" ".join(rng.choice(WORDS) for _ in range(rng.randint(low, high))) for _ in range(docs)]


def cases():
    rng = random.Random(2007)
    return [
        {"input": {"docs": ["cats and dogs", "dogs chase cats", "birds sing"], "stopwords": STOP, "min_df": 1, "max_size": 10, "queries": ["cats", "singing birds"]}, "hidden": False},
        {"input": {"docs": ["search engines rank documents", "ranking documents by terms", "fast search"], "stopwords": STOP, "min_df": 1, "max_size": 10, "queries": ["search documents"]}, "hidden": False},
        {"input": {"docs": ["cats and dogs", "dogs chase cats", "birds sing"], "stopwords": STOP, "min_df": 1, "max_size": 10, "queries": ["zebra", "the cats"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": corpus(rng, 6, 4, 12), "stopwords": STOP, "min_df": 2, "max_size": 9, "queries": corpus(rng, 3, 2, 8)}, "hidden": True},
        {"input": {"docs": ["", "cats", "cats cats"], "stopwords": STOP, "min_df": 1, "max_size": 5, "queries": ["cats"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": ["the of", "and to"], "stopwords": STOP, "min_df": 1, "max_size": 5, "queries": ["anything"]}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": corpus(rng, 90, 4, 12), "stopwords": STOP, "min_df": 2, "max_size": 20, "queries": corpus(rng, 10, 1, 8) + ["zebra"]}, "hidden": True, "tags": ["large"]},
    ]

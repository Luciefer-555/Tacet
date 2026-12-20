import random

STOP = ["the", "a", "an", "and", "of", "to", "in", "is", "on", "for"]
WORDS = ["search", "searching", "engine", "engines", "rank", "ranking", "ranked", "document", "documents", "query",
         "queries", "term", "terms", "index", "indexed", "vector", "vectors", "cosine", "weight", "weights", "the", "a",
         "of", "to", "in", "fast", "faster", "word", "words", "stem", "stemming", "token", "tokens", "match", "matched"]


def corpus(rng, docs, low, high):
    return [" ".join(rng.choice(WORDS) for _ in range(rng.randint(low, high))) for _ in range(docs)]


def cases():
    rng = random.Random(2004)
    return [
        {"input": {"docs": ["The cat sat on the mat", "A dog chased the cats", "Dogs and cats"], "stopwords": STOP, "min_df": 1, "max_size": 10}, "hidden": False},
        {"input": {"docs": ["search engines rank documents", "ranking a query", "documents of terms"], "stopwords": STOP, "min_df": 2, "max_size": 5}, "hidden": False},
        {"input": {"docs": ["cats cats cats cats", "a dog", "the dog and a bird"], "stopwords": STOP, "min_df": 2, "max_size": 10}, "hidden": True},
        {"input": {"docs": corpus(rng, 6, 4, 10), "stopwords": STOP, "min_df": 2, "max_size": 8}, "hidden": True},
        {"input": {"docs": ["zebra zebra", "apple", "mango apple"], "stopwords": STOP, "min_df": 1, "max_size": 2}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": ["the and of", "rare words only once", ""], "stopwords": STOP, "min_df": 1, "max_size": 50}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": ["one", "two"], "stopwords": [], "min_df": 3, "max_size": 5}, "hidden": True, "tags": ["edge"]},
        {"input": {"docs": corpus(rng, 100, 4, 12), "stopwords": STOP, "min_df": 3, "max_size": 25}, "hidden": True, "tags": ["large"]},
    ]

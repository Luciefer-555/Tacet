def idf_weights(docs_terms, vocabulary):
    # Unsmoothed IDF: ln(n / df) + 1.
    n = len(docs_terms)
    df = document_frequency(docs_terms)
    return [math.log(n / df[term]) + 1 for term in vocabulary]


def tfidf(counts, idf):
    weights = [count * weight for count, weight in zip(counts, idf)]
    length = math.sqrt(sum(w * w for w in weights))
    return [w / length for w in weights] if length else [0.0] * len(weights)

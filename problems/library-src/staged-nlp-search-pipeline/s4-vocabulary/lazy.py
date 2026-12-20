def analyse(text, stopwords):
    stop = set(stopwords)
    return [stem(token) for token in tokenize(text) if token not in stop]


def document_frequency(docs_terms):
    # Counts every occurrence, so a term repeated in one document looks common.
    df = {}
    for terms in docs_terms:
        for term in terms:
            df[term] = df.get(term, 0) + 1
    return df


def build_vocabulary(docs_terms, min_df, max_size):
    df = document_frequency(docs_terms)
    ranked = sorted((term for term in df if df[term] >= min_df), key=lambda term: (-df[term], term))
    return ranked[:max_size]

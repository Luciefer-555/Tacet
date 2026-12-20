def build_index(docs, stopwords, min_df, max_size):
    docs_terms = [analyse(doc, stopwords) for doc in docs]
    vocabulary = build_vocabulary(docs_terms, min_df, max_size)
    idf = idf_weights(docs_terms, vocabulary)
    vectors = [tfidf(bag_of_words(terms, vocabulary), idf) for terms in docs_terms]
    return {"stopwords": stopwords, "vocabulary": vocabulary, "idf": idf, "vectors": vectors}


def search(query, index, top):
    query_vector = tfidf(bag_of_words(analyse(query, index["stopwords"]), index["vocabulary"]), index["idf"])
    scored = [(doc, cosine(query_vector, vector)) for doc, vector in enumerate(index["vectors"])]
    # reverse=True also reverses the tie-break, so equal scores come out highest index first.
    ranked = sorted((pair for pair in scored if pair[1] > 0), key=lambda pair: (pair[1], pair[0]), reverse=True)
    return ranked[:top]

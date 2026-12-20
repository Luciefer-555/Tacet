# Stage 7 starts from your accepted stage 6 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys
import unicodedata


def cosine(u, v):
    raise NotImplementedError("cosine")


def main():
    data = json.loads(sys.stdin.read())
    docs_terms = [analyse(doc, data["stopwords"]) for doc in data["docs"]]
    vocabulary = build_vocabulary(docs_terms, data["min_df"], data["max_size"])
    idf = idf_weights(docs_terms, vocabulary)
    doc_counts = [bag_of_words(terms, vocabulary) for terms in docs_terms]
    query_counts = [bag_of_words(analyse(query, data["stopwords"]), vocabulary) for query in data["queries"]]
    for q in query_counts:
        print(" ".join(fmt(cosine(q, d)) for d in doc_counts))
    print("---")
    doc_vectors = [tfidf(counts, idf) for counts in doc_counts]
    for q in query_counts:
        query_vector = tfidf(q, idf)
        print(" ".join(fmt(cosine(query_vector, d)) for d in doc_vectors))


main()

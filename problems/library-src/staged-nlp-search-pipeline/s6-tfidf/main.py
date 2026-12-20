def main():
    data = json.loads(sys.stdin.read())
    docs_terms = [analyse(doc, data["stopwords"]) for doc in data["docs"]]
    vocabulary = build_vocabulary(docs_terms, data["min_df"], data["max_size"])
    idf = idf_weights(docs_terms, vocabulary)
    for terms in docs_terms:
        print(" ".join(fmt(w) for w in tfidf(bag_of_words(terms, vocabulary), idf)))
    print("---")
    for query in data["queries"]:
        print(" ".join(fmt(w) for w in tfidf(bag_of_words(analyse(query, data["stopwords"]), vocabulary), idf)))


main()

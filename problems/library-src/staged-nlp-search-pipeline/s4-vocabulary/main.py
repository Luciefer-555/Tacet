def main():
    data = json.loads(sys.stdin.read())
    docs_terms = [analyse(doc, data["stopwords"]) for doc in data["docs"]]
    df = document_frequency(docs_terms)
    vocabulary = build_vocabulary(docs_terms, data["min_df"], data["max_size"])
    print("%d terms" % len(vocabulary))
    for index, term in enumerate(vocabulary):
        print("%d %s %d" % (index, term, df[term]))


main()

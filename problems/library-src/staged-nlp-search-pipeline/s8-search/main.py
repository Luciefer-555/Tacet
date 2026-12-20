def main():
    data = json.loads(sys.stdin.read())
    index = build_index(data["docs"], data["stopwords"], data["min_df"], data["max_size"])
    for query in data["queries"]:
        results = search(query, index, data["top"])
        print(" ".join("%d:%s" % (doc, fmt(score)) for doc, score in results) if results else "(no results)")


main()

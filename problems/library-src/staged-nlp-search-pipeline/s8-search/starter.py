# Stage 8 starts from your accepted stage 7 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys
import unicodedata


def build_index(docs, stopwords, min_df, max_size):
    raise NotImplementedError("build_index")


def search(query, index, top):
    raise NotImplementedError("search")


def main():
    data = json.loads(sys.stdin.read())
    index = build_index(data["docs"], data["stopwords"], data["min_df"], data["max_size"])
    for query in data["queries"]:
        results = search(query, index, data["top"])
        print(" ".join("%d:%s" % (doc, fmt(score)) for doc, score in results) if results else "(no results)")


main()

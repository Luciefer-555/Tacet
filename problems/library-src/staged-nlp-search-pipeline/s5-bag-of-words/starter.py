# Stage 5 starts from your accepted stage 4 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys
import unicodedata


def bag_of_words(terms, vocabulary):
    raise NotImplementedError("bag_of_words")


def main():
    data = json.loads(sys.stdin.read())
    docs_terms = [analyse(doc, data["stopwords"]) for doc in data["docs"]]
    vocabulary = build_vocabulary(docs_terms, data["min_df"], data["max_size"])
    print(json.dumps(vocabulary))
    for terms in docs_terms:
        print(" ".join(str(c) for c in bag_of_words(terms, vocabulary)))
    print("---")
    for query in data["queries"]:
        print(" ".join(str(c) for c in bag_of_words(analyse(query, data["stopwords"]), vocabulary)))


main()

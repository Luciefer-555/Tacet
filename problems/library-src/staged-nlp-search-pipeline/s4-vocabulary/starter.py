# Stage 4 starts from your accepted stage 3 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys
import unicodedata


def analyse(text, stopwords):
    raise NotImplementedError("analyse")


def document_frequency(docs_terms):
    raise NotImplementedError("document_frequency")


def build_vocabulary(docs_terms, min_df, max_size):
    raise NotImplementedError("build_vocabulary")


def main():
    data = json.loads(sys.stdin.read())
    docs_terms = [analyse(doc, data["stopwords"]) for doc in data["docs"]]
    df = document_frequency(docs_terms)
    vocabulary = build_vocabulary(docs_terms, data["min_df"], data["max_size"])
    print("%d terms" % len(vocabulary))
    for index, term in enumerate(vocabulary):
        print("%d %s %d" % (index, term, df[term]))


main()

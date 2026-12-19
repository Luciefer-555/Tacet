import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def tfidf(docs):
    """Return one dict {term: weight} per document, each L2-normalised."""
    raise NotImplementedError("tfidf")


def main():
    data = json.loads(sys.stdin.read())
    for weights in tfidf(data["docs"]):
        if not weights:
            print("(empty)")
            continue
        print(" ".join("%s:%s" % (term, fmt(weights[term])) for term in sorted(weights)))


main()

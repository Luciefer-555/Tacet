import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def tfidf(docs):
    """Return one dict {term: weight} per document, each L2-normalised."""
    n = len(docs)
    df = {}
    for doc in docs:
        for term in set(doc):
            df[term] = df.get(term, 0) + 1
    vectors = []
    for doc in docs:
        counts = {}
        for term in doc:
            counts[term] = counts.get(term, 0) + 1
        weights = {term: (count / len(doc)) * (math.log((1 + n) / (1 + df[term])) + 1) for term, count in counts.items()}
        length = math.sqrt(sum(w * w for w in weights.values()))
        vectors.append({term: w / length for term, w in weights.items()} if length else {})
    return vectors


def main():
    data = json.loads(sys.stdin.read())
    for weights in tfidf(data["docs"]):
        if not weights:
            print("(empty)")
            continue
        print(" ".join("%s:%s" % (term, fmt(weights[term])) for term in sorted(weights)))


main()

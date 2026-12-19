import json
import sys


def top_ngrams(tokens, n, pad, top):
    """Return a list of (ngram_tuple, count), already ordered and cut to `top`."""
    raise NotImplementedError("top_ngrams")


def main():
    data = json.loads(sys.stdin.read())
    rows = top_ngrams(data["tokens"], data["n"], data["pad"], data["top"])
    if not rows:
        print("(none)")
    for gram, count in rows:
        print("%d\t%s" % (count, " ".join(gram)))


main()

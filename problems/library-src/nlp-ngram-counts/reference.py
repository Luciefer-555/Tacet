import json
import sys


def top_ngrams(tokens, n, pad, top):
    """Return a list of (ngram_tuple, count), already ordered and cut to `top`."""
    if pad:
        tokens = ["<s>"] * (n - 1) + list(tokens) + ["</s>"] * (n - 1)
    counts = {}
    for start in range(len(tokens) - n + 1):
        gram = tuple(tokens[start:start + n])
        counts[gram] = counts.get(gram, 0) + 1
    ordered = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return ordered[:top]


def main():
    data = json.loads(sys.stdin.read())
    rows = top_ngrams(data["tokens"], data["n"], data["pad"], data["top"])
    if not rows:
        print("(none)")
    for gram, count in rows:
        print("%d\t%s" % (count, " ".join(gram)))


main()

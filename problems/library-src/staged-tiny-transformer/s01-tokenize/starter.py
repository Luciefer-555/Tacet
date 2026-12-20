import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def print_matrix(rows):
    for row in rows:
        print(" ".join(fmt(v) for v in row))


PAD_ID = 0
UNK_ID = 1


def tokenize(text):
    raise NotImplementedError("tokenize")


def encode(text, vocab, max_len):
    raise NotImplementedError("encode")


def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        print(json.dumps(tokenize(text)))
        print(" ".join(str(i) for i in encode(text, data["vocab"], data["max_len"])))


main()

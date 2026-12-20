import json
import math
import sys
import unicodedata


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def normalise(text):
    raise NotImplementedError("normalise")


def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        print(json.dumps(normalise(text)))


main()

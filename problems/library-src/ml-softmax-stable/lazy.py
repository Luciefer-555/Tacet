import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def softmax(row):
    exps = [math.exp(value) for value in row]
    total = sum(exps)
    return [e / total for e in exps]


def log_softmax(row):
    return [math.log(p) for p in softmax(row)]


def main():
    data = json.loads(sys.stdin.read())
    for row in data["logits"]:
        print(" ".join(fmt(v) for v in softmax(row)))
    print("---")
    for row in data["logits"]:
        print(" ".join(fmt(v) for v in log_softmax(row)))


main()

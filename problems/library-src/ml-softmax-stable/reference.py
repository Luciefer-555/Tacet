import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def log_softmax(row):
    top = max(row)
    # Every shifted logit is <= 0, so exp never overflows, and the sum is >= 1.
    log_total = math.log(sum(math.exp(value - top) for value in row))
    return [value - top - log_total for value in row]


def softmax(row):
    top = max(row)
    exps = [math.exp(value - top) for value in row]
    total = sum(exps)
    return [e / total for e in exps]


def main():
    data = json.loads(sys.stdin.read())
    for row in data["logits"]:
        print(" ".join(fmt(v) for v in softmax(row)))
    print("---")
    for row in data["logits"]:
        print(" ".join(fmt(v) for v in log_softmax(row)))


main()

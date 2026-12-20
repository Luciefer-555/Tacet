# Stage 10 starts from your accepted stage 9 program, which the workspace loads
# here. Keep everything so far and add the functions below it.
import json
import math
import sys


def mean_pool(X, ids):
    raise NotImplementedError("mean_pool")


def classify(text, model):
    raise NotImplementedError("classify")


def main():
    data = json.loads(sys.stdin.read())
    for text in data["texts"]:
        probabilities = classify(text, data["model"])
        best = probabilities.index(max(probabilities))
        print(" ".join([data["labels"][best]] + [fmt(p) for p in probabilities]))


main()

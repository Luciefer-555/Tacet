# Stage 5 starts from your accepted stage 4 program, which the workspace loads
# here. Keep everything so far and add train() below it.
import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def train(params, X, y, lr, epochs, report_every):
    """Return (reported, final_params); reported is a list of (epoch, loss)."""
    raise NotImplementedError("train")


def main():
    data = json.loads(sys.stdin.read())
    X, y = data["X"], data["y"]
    reported, params = train(read_params(data), X, y, data["lr"], data["epochs"], data["report_every"])
    for epoch, loss in reported:
        print("epoch %d loss %s" % (epoch, fmt(loss)))
    print("final loss %s" % fmt(cross_entropy(forward(params, X)["z2"], y)))
    correct = sum(1 for guess, label in zip(predict(params, X), y) if guess == label)
    print("accuracy %d/%d" % (correct, len(y)))


main()

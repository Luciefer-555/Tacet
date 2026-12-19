# Stage 4 starts from your accepted stage 3 program, which the workspace loads
# here. Keep everything so far and add train_step() below it.
import json
import math
import sys


def fmt(value):
    """Six decimals, and never -0.000000."""
    text = "%.6f" % value
    return "0.000000" if text == "-0.000000" else text


def train_step(params, X, y, lr):
    """Return (loss_before, new_params)."""
    raise NotImplementedError("train_step")


def main():
    data = json.loads(sys.stdin.read())
    X, y = data["X"], data["y"]
    loss, params = train_step(read_params(data), X, y, data["lr"])
    print(fmt(loss))
    print(fmt(cross_entropy(forward(params, X)["z2"], y)))
    print_gradients(params)


main()

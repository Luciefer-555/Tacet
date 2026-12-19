"""Check the problem library's analytic gradients against finite differences.

    python scripts/problem-library/gradcheck.py

Every expected output in the library is what a reference printed, so a
reference with a wrong derivative would pass its own tests. This loads each
reference that computes a gradient from its built seed file in problems/pilot/,
runs its functions on random inputs, and compares every gradient entry with a
central finite difference of the loss the same reference computes.

It also runs the lazy fixtures whose bug is a wrong gradient and requires the
same comparison to reject them, which shows the check can fail.

Prints a JSON report and exits 1 on any failure. Stdlib only.
"""

import json
import os
import random
import sys

sys.dont_write_bytecode = True

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EPS = 1e-5
ABS_TOL = 1e-6
REL_TOL = 1e-5


def load(slug, stage, which):
    """Execute a reference or lazy fixture without its trailing main() call."""
    with open(os.path.join(ROOT, "problems", "pilot", slug + ".json"), encoding="utf-8") as handle:
        data = json.load(handle)
    if stage is None:
        source = data["referenceSolution"] if which == "reference" else data["library"]["lazySolution"]
    else:
        source = data["stages"][stage - 1]["referenceSolution"] if which == "reference" else data["library"]["stages"][stage - 1]["lazySolution"]
    body = source.rstrip()
    if not body.endswith("main()"):
        raise SystemExit("%s: expected the program to end with main()" % slug)
    namespace = {"__name__": "library_gradcheck"}
    exec(compile(body[: -len("main()")], "%s %s" % (slug, which), "exec"), namespace)
    return namespace


def cells(value):
    """Every (container, index) of a vector or a matrix, in row order."""
    if value and isinstance(value[0], list):
        for row in value:
            for j in range(len(row)):
                yield row, j
    else:
        for j in range(len(value)):
            yield value, j


def flat(value):
    return [v for row in value for v in row] if value and isinstance(value[0], list) else list(value)


def numeric_gradient(loss, value):
    grads = []
    for container, j in cells(value):
        original = container[j]
        container[j] = original + EPS
        up = loss()
        container[j] = original - EPS
        down = loss()
        container[j] = original
        grads.append((up - down) / (2 * EPS))
    return grads


def agrees(analytic, numeric):
    return len(analytic) == len(numeric) and all(abs(a - n) <= ABS_TOL + REL_TOL * abs(n) for a, n in zip(analytic, numeric))


def params_agree(loss, params, analytic):
    return all(agrees(flat(analytic[name]), numeric_gradient(loss, params[name])) for name in params)


def nonzero(rng, low, high):
    value = 0.0
    while abs(value) < 0.05:
        value = rng.uniform(low, high)
    return value


def matrix(rng, rows, cols, scale=1.0):
    return [[nonzero(rng, -scale, scale) for _ in range(cols)] for _ in range(rows)]


def vector(rng, size, scale=1.0):
    return [nonzero(rng, -scale, scale) for _ in range(size)]


def check_mse(ns, rng):
    X, y = matrix(rng, 6, 3, 2.0), vector(rng, 6, 3.0)
    params = {"w": vector(rng, 3), "b": [0.3]}
    _, grad_w, grad_b = ns["mse_and_gradient"](X, y, params["w"], params["b"][0])
    loss = lambda: ns["mse_and_gradient"](X, y, params["w"], params["b"][0])[0]
    return params_agree(loss, params, {"w": grad_w, "b": [grad_b]})


def check_logistic(ns, rng):
    X = matrix(rng, 8, 3, 2.0)
    y = [rng.randint(0, 1) for _ in range(8)]
    params = {"w": vector(rng, 3), "b": [0.2]}
    lr = 0.1
    new_w, new_b = ns["gd_step"](X, y, params["w"], params["b"][0], lr)
    implied = {"w": [(old - new) / lr for old, new in zip(params["w"], new_w)], "b": [(params["b"][0] - new_b) / lr]}
    loss = lambda: ns["loss"](X, y, params["w"], params["b"][0])
    return params_agree(loss, params, implied)


def check_penalty(ns, rng):
    params = {"weights": matrix(rng, 3, 4)}
    l1, l2 = 0.3, 0.7
    analytic = {"weights": ns["penalty_gradient"](params["weights"], l1, l2)}
    loss = lambda: ns["penalty"](params["weights"], [1.0, -2.0], l1, l2)
    return params_agree(loss, params, analytic)


def check_leaky(ns, rng):
    params = {"x": vector(rng, 10, 3.0)}
    upstream, alpha = vector(rng, 10), 0.2
    analytic = {"x": ns["leaky_relu_backward"](params["x"], upstream, alpha)}
    loss = lambda: sum(u * v for u, v in zip(upstream, ns["leaky_relu"](params["x"], alpha)))
    return params_agree(loss, params, analytic)


def tiny_net(rng):
    params = {"W1": matrix(rng, 3, 4), "b1": vector(rng, 4, 0.5), "W2": matrix(rng, 4, 3), "b2": vector(rng, 3, 0.5)}
    return params, matrix(rng, 5, 3, 2.0), [rng.randint(0, 2) for _ in range(5)]


def check_nn_backward(ns, rng):
    params, X, y = tiny_net(rng)
    analytic = ns["backward"](params, X, y, ns["forward"](params, X))
    loss = lambda: ns["cross_entropy"](ns["forward"](params, X)["z2"], y)
    return params_agree(loss, params, analytic)


def check_nn_step(ns, rng):
    params, X, y = tiny_net(rng)
    lr = 0.05
    _, new = ns["train_step"](params, X, y, lr)
    implied = {name: [(old - fresh) / lr for old, fresh in zip(flat(params[name]), flat(new[name]))] for name in params}
    loss = lambda: ns["cross_entropy"](ns["forward"](params, X)["z2"], y)
    return params_agree(loss, params, implied)


def check_rnn_bptt(ns, rng):
    params = {"Wx": matrix(rng, 4, 3, 0.8), "Wh": matrix(rng, 4, 4, 0.8), "b": vector(rng, 4, 0.5),
              "Wy": matrix(rng, 2, 4, 0.8), "by": vector(rng, 2, 0.5)}
    xs, h0, ys = matrix(rng, 5, 3), vector(rng, 4, 0.5), matrix(rng, 5, 2)
    analytic = ns["bptt"](params, xs, h0, ys)

    def loss():
        states = ns["rnn_forward"](params["Wx"], params["Wh"], params["b"], xs, h0)
        return ns["sequence_loss"](ns["sequence_outputs"](params["Wy"], params["by"], states), ys)

    return params_agree(loss, params, analytic)


# (label, slug, stage, check, whether the lazy fixture's bug is a wrong gradient)
CHECKS = [
    ("ml-mse-gradient", "ml-mse-gradient", None, check_mse, True),
    ("ml-logistic-gd-step", "ml-logistic-gd-step", None, check_logistic, False),
    ("ml-l1-l2-penalty", "ml-l1-l2-penalty", None, check_penalty, False),
    ("ml-leaky-relu", "ml-leaky-relu", None, check_leaky, False),
    ("staged-tiny-neural-net stage 3", "staged-tiny-neural-net", 3, check_nn_backward, True),
    ("staged-tiny-neural-net stage 4", "staged-tiny-neural-net", 4, check_nn_step, True),
    ("staged-tiny-rnn stage 4", "staged-tiny-rnn", 4, check_rnn_bptt, True),
]


def main():
    report = {"checked": [], "lazyRejected": [], "failures": []}
    for label, slug, stage, check, lazy_has_wrong_gradient in CHECKS:
        if check(load(slug, stage, "reference"), random.Random(label)):
            report["checked"].append(label)
        else:
            report["failures"].append("%s: reference gradient disagrees with finite differences" % label)
        if lazy_has_wrong_gradient:
            if check(load(slug, stage, "lazy"), random.Random(label)):
                report["failures"].append("%s: the lazy fixture's wrong gradient was not detected" % label)
            else:
                report["lazyRejected"].append(label)
    print(json.dumps(report, indent=2))
    return 1 if report["failures"] else 0


if __name__ == "__main__":
    sys.exit(main())

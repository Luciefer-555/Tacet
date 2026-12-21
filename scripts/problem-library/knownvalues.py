"""Check library references against hand-computed values and invariants.

    python scripts/problem-library/knownvalues.py

Every expected output in the library is what a reference printed, so a
reference with a wrong formula would pass its own tests. This loads the
functions of selected references from their built seed files in
problems/pilot/ and checks them two ways that do not depend on the reference:

- known values: inputs small enough to work out by hand, with the arithmetic
  written in a comment next to each expected value;
- invariants: properties that hold for any input (attention weights sum to 1,
  layer-norm rows have mean 0 and variance 1, cosine is symmetric, ...),
  checked on seeded random inputs. The business scenarios are compared with
  a brute-force second method instead.

It then runs the same checks on each reference's lazy wrong fixture and
requires them to fail, which shows the checks can catch a wrong formula.

Prints a JSON report and exits 1 on any failure. Stdlib only.
"""

import itertools
import json
import math
import os
import random
import sys

sys.dont_write_bytecode = True

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TOL = 1e-9
LN2, LN3 = math.log(2), math.log(3)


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
    namespace = {"__name__": "library_knownvalues"}
    exec(compile(body[: -len("main()")], "%s %s" % (slug, which), "exec"), namespace)
    return namespace


class Checker:
    """Collects failures; every comparison is recorded with a label."""

    def __init__(self):
        self.failures = []

    def close(self, label, got, want, tol=TOL):
        if not same(got, want, tol):
            self.failures.append("%s: got %r, want %r" % (label, got, want))

    def true(self, label, condition):
        if not condition:
            self.failures.append(label)


def same(got, want, tol):
    if isinstance(want, (list, tuple)):
        return isinstance(got, (list, tuple)) and len(got) == len(want) and all(same(g, w, tol) for g, w in zip(got, want))
    if isinstance(want, dict):
        return isinstance(got, dict) and set(got) == set(want) and all(same(got[k], want[k], tol) for k in want)
    if isinstance(want, str) or isinstance(want, bool):
        return got == want
    return isinstance(got, (int, float)) and abs(got - want) <= tol


def vector(rng, size, scale=3.0):
    return [rng.uniform(-scale, scale) for _ in range(size)]


def matrix(rng, rows, cols, scale=3.0):
    return [vector(rng, cols, scale) for _ in range(rows)]


# ---------------------------------------------------------------- softmax

def check_softmax(ns, rng, c, with_log=False):
    softmax = ns["softmax"]
    # e^0 = 1 three times, sum 3: each weight is 1/3.
    c.close("softmax([0, 0, 0])", softmax([0.0, 0.0, 0.0]), [1 / 3, 1 / 3, 1 / 3])
    # e^0 = 1 and e^ln2 = 2, sum 3: weights 1/3 and 2/3.
    c.close("softmax([0, ln 2])", softmax([0.0, LN2]), [1 / 3, 2 / 3])
    # e^ln1..e^ln4 = 1, 2, 3, 4, sum 10: weights 0.1, 0.2, 0.3, 0.4.
    c.close("softmax([ln 1, ln 2, ln 3, ln 4])", softmax([0.0, LN2, LN3, math.log(4)]), [0.1, 0.2, 0.3, 0.4])
    # Shifting by the maximum gives [-ln 3, 0] -> e^ = [1/3, 1], sum 4/3: weights 1/4 and 3/4.
    # Without the shift, e^1000 overflows.
    c.close("softmax([1000, 1000 + ln 3])", softmax([1000.0, 1000.0 + LN3]), [0.25, 0.75])
    if with_log:
        # log(1/3) = -ln 3 and log(2/3) = ln 2 - ln 3.
        c.close("log_softmax([0, ln 2])", ns["log_softmax"]([0.0, LN2]), [-LN3, LN2 - LN3])
    for trial in range(50):
        row = vector(rng, rng.randint(1, 8), 20.0)
        p = softmax(row)
        c.true("softmax sums to 1 (trial %d)" % trial, abs(sum(p) - 1) <= 1e-12)
        c.true("softmax values are in (0, 1] (trial %d)" % trial, all(0 < v <= 1 for v in p))
        c.close("softmax(x + 7) == softmax(x) (trial %d)" % trial, softmax([v + 7 for v in row]), p, 1e-12)
        if with_log:
            c.close("log_softmax == log(softmax) (trial %d)" % trial, ns["log_softmax"](row), [math.log(v) for v in p], 1e-9)


def check_ml_softmax(ns, rng, c):
    check_softmax(ns, rng, c, with_log=True)


# ---------------------------------------------------------------- attention

def check_attention(ns, rng, c):
    check_softmax(ns, rng, c)
    attention = ns["attention"]
    # d_k = 4, so scores are Q.K / 2. Q.K = [2 ln 3, 0] -> scores [ln 3, 0];
    # e^ = [3, 1], sum 4: weights [3/4, 1/4]; output 3/4 [4, 0] + 1/4 [0, 8] = [3, 2].
    output, weights = attention([[1, 0, 0, 0]], [[2 * LN3, 0, 0, 0], [0, 0, 0, 0]], [[4, 0], [0, 8]])
    c.close("attention weights, d_k = 4", weights, [[0.75, 0.25]])
    c.close("attention output, d_k = 4", output, [[3, 2]])
    # d_k = 1: scores [ln 2 * 1, ln 2 * 0] = [ln 2, 0]; weights [2/3, 1/3]; output 2/3 * 1 + 1/3 * 0.
    output, weights = attention([[LN2]], [[1], [0]], [[1], [0]])
    c.close("attention, d_k = 1", (output, weights), ([[2 / 3]], [[2 / 3, 1 / 3]]))
    # A zero query scores 0 against every key: uniform weights, output = mean of V's rows.
    output, weights = attention([[0, 0]], [[1, 2], [3, 4], [5, 6]], [[3, 0], [6, 3], [0, 9]])
    c.close("attention with a zero query", (output, weights), ([[3, 4]], [[1 / 3, 1 / 3, 1 / 3]]))
    for trial in range(30):
        n_q, n_k, d_k, d_v = rng.randint(1, 5), rng.randint(1, 6), rng.randint(1, 6), rng.randint(1, 4)
        Q, K, V = matrix(rng, n_q, d_k), matrix(rng, n_k, d_k), matrix(rng, n_k, d_v)
        output, weights = attention(Q, K, V)
        for row in weights:
            c.true("attention weights sum to 1 (trial %d)" % trial, abs(sum(row) - 1) <= 1e-12)
            c.true("attention weights are non-negative (trial %d)" % trial, all(w >= 0 for w in row))
        for row in output:
            for j, value in enumerate(row):
                column = [v[j] for v in V]
                c.true("attention output is a convex mix of V (trial %d)" % trial, min(column) - 1e-12 <= value <= max(column) + 1e-12)
        # Reordering the keys together with their values changes nothing.
        order = list(range(n_k))
        rng.shuffle(order)
        shuffled_output, _ = attention(Q, [K[i] for i in order], [V[i] for i in order])
        c.close("attention is invariant to key order (trial %d)" % trial, shuffled_output, output, 1e-12)


def check_masked_attention(ns, rng, c):
    masked_attention, attention_mask = ns["masked_attention"], ns["attention_mask"]
    Q, K, V = [[1, 0, 0, 0]], [[2 * LN3, 0, 0, 0], [0, 0, 0, 0]], [[4, 0], [0, 8]]
    # Nothing masked: the unmasked result, weights [3/4, 1/4], output [3, 2].
    c.close("masked attention, nothing masked", masked_attention(Q, K, V, [[True, True]]), ([[3, 2]], [[0.75, 0.25]]))
    # Key 0 masked: the softmax over the one kept score is 1, so output = V[1] = [0, 8].
    c.close("masked attention, key 0 masked", masked_attention(Q, K, V, [[False, True]]), ([[0, 8]], [[0.0, 1.0]]))
    # Three keys, the third masked: the first two keep their [3/4, 1/4] split.
    K3, V3 = K + [[100, 0, 0, 0]], V + [[1000, 1000]]
    c.close("masked attention, key 2 masked", masked_attention(Q, K3, V3, [[True, True, False]]), ([[3, 2]], [[0.75, 0.25, 0.0]]))
    # Every key masked: zero weights and a zero output row.
    c.close("masked attention, everything masked", masked_attention(Q, K, V, [[False, False]]), ([[0.0, 0.0]], [[0.0, 0.0]]))
    # Causal: query i sees keys 0..i. Padding: id 0 is never visible.
    c.close("causal mask", attention_mask([5, 6], 2, True), [[True, False], [True, True]])
    c.close("padding mask", attention_mask([5, 0, 7], 1, False), [[True, False, True]])
    c.close("causal and padding mask", attention_mask([0, 4, 5], 3, True), [[False, False, False], [False, True, False], [False, True, True]])
    for trial in range(30):
        n, d = rng.randint(1, 6), rng.randint(1, 5)
        Q, K, V = matrix(rng, n, d), matrix(rng, n, d), matrix(rng, n, 3)
        ids = [rng.choice([0, 3, 4, 5]) for _ in range(n)]
        mask = attention_mask(ids, n, rng.random() < 0.5)
        _, weights = masked_attention(Q, K, V, mask)
        for row, keep in zip(weights, mask):
            c.true("masked weights are exactly 0 (trial %d)" % trial, all(w == 0 for w, k in zip(row, keep) if not k))
            expected_total = 1.0 if any(keep) else 0.0
            c.true("kept weights sum to 1 (trial %d)" % trial, abs(sum(row) - expected_total) <= 1e-12)


# ---------------------------------------------------------------- layer norm

def check_layer_norm(ns, rng, c):
    layer_norm = ns["layer_norm"]
    # [0, 2]: mean 1, deviations [-1, 1], variance (1 + 1) / 2 = 1: output [-1, 1].
    c.close("layer_norm([0, 2])", layer_norm([[0, 2]], [1, 1], [0, 0], eps=0), [[-1, 1]])
    # [1, 2, 3, 4]: mean 2.5, deviations [-1.5, -0.5, 0.5, 1.5],
    # variance (2.25 + 0.25 + 0.25 + 2.25) / 4 = 1.25, sqrt(1.25) = sqrt(5) / 2,
    # so 1.5 / (sqrt(5) / 2) = 3 / sqrt(5) and 0.5 / (sqrt(5) / 2) = 1 / sqrt(5).
    r5 = 5 ** 0.5
    c.close("layer_norm([1, 2, 3, 4])", layer_norm([[1, 2, 3, 4]], [1, 1, 1, 1], [0, 0, 0, 0], eps=0), [[-3 / r5, -1 / r5, 1 / r5, 3 / r5]])
    # gamma and beta scale and shift each column: [-1, 1] * [2, 3] + [1, -1] = [-1, 2].
    c.close("layer_norm with gamma and beta", layer_norm([[0, 2]], [2, 3], [1, -1], eps=0), [[-1, 2]])
    # A constant row has variance 0; eps keeps it finite and the output is beta.
    c.close("layer_norm of a constant row", layer_norm([[5, 5]], [1, 1], [0.5, 0.5]), [[0.5, 0.5]])
    # add_and_norm: [1, 1] + [-1, 1] = [0, 2] -> [-1, 1] / sqrt(1 + 1e-5), within 1e-5 of [-1, 1].
    c.close("add_and_norm", ns["add_and_norm"]([[1, 1]], [[-1, 1]], [1, 1], [0, 0]), [[-1, 1]], 1e-5)
    for trial in range(30):
        d = rng.randint(2, 12)
        rows = matrix(rng, rng.randint(1, 4), d)
        for row in layer_norm(rows, [1] * d, [0] * d, eps=0):
            mean = sum(row) / d
            variance = sum((v - mean) ** 2 for v in row) / d
            c.true("layer_norm rows have mean 0 (trial %d)" % trial, abs(mean) <= 1e-12)
            c.true("layer_norm rows have variance 1 (trial %d)" % trial, abs(variance - 1) <= 1e-9)


# ---------------------------------------------------------------- stemmer

# Each word, traced through the rules: plural step, then suffix step (removed
# only if >= 3 characters with a vowel remain), then the double-consonant step.
STEMS = {
    "caresses": "caress",   # sses -> ss
    "ponies": "pony",       # ies -> y
    "cats": "cat",          # s removed
    "glass": "glass",       # ss: no change
    "status": "status",     # us: no change
    "running": "run",       # ing leaves "runn" (vowel u), double n -> "run"
    "hopped": "hop",        # ed leaves "hopp", double p -> "hop"
    "hopping": "hop",       # ing leaves "hopp", double p -> "hop"
    "sing": "sing",         # ing would leave "s", too short: unchanged
    "singing": "sing",      # ing leaves "sing"; "ng" is not a double
    "feed": "feed",         # ed would leave "fe", too short: unchanged
    "falling": "fall",      # ing leaves "fall"; double l is kept
    "buzzing": "buzz",      # ing leaves "buzz"; double z is kept
    "quickly": "quick",     # ly leaves "quick"
    "flies": "fly",         # ies -> "fly"; ly would leave "f", too short
    "agreed": "agre",       # ed leaves "agre"
    "stories": "story",     # ies -> y
    "bus": "bus",           # 3 characters or fewer: unchanged
}


def check_stemmer(ns, rng, c):
    stem = ns["stem"]
    for word, expected in STEMS.items():
        c.close("stem(%r)" % word, stem(word), expected)
    letters = "abcdefgilnorstuyz"
    for trial in range(200):
        word = "".join(rng.choice(letters) for _ in range(rng.randint(1, 9))) + rng.choice(["", "s", "es", "ies", "ing", "ed", "ly"])
        result = stem(word)
        c.true("stem never lengthens a word (%r)" % word, len(result) <= len(word))
        if len(word) <= 3:
            c.true("stem leaves short words alone (%r)" % word, result == word)


# ---------------------------------------------------------------- TF-IDF

def check_l1_tfidf(ns, rng, c):
    tfidf = ns["tfidf"]
    # n = 3. x is in all 3 documents: idf = ln(4 / 4) + 1 = 1. y is in 1: idf = ln(4 / 2) + 1 = 1 + ln 2.
    # Document 0: tf x = tf y = 1/2, raw weights [1/2, (1 + ln 2) / 2]; dividing by the
    # length gives x = 1 / sqrt(1 + (1 + ln 2)^2), y = (1 + ln 2) / sqrt(1 + (1 + ln 2)^2).
    # Documents 1 and 2 hold only x: weight 1.
    a = 1 + LN2
    length = math.sqrt(1 + a * a)
    c.close("tfidf, x in every document", tfidf([["x", "y"], ["x"], ["x"]]), [{"x": 1 / length, "y": a / length}, {"x": 1.0}, {"x": 1.0}])
    # n = 3. x occurs twice but only in document 0: df = 1, idf = 1 + ln 2.
    # y is in documents 0 and 1: df = 2, idf = ln(4 / 3) + 1. z: df = 1, idf = 1 + ln 2.
    # Document 0: tf x = 2/3, tf y = 1/3: raw [2 (1 + ln 2) / 3, (1 + ln(4/3)) / 3], then normalised.
    b = 1 + math.log(4 / 3)
    length = math.sqrt((2 * a) ** 2 + b ** 2)
    c.close("tfidf, repeated term", tfidf([["x", "x", "y"], ["y"], ["z"]])[0], {"x": 2 * a / length, "y": b / length})
    c.close("tfidf of an empty document", tfidf([["x"], []])[1], {})
    for trial in range(30):
        docs = [[rng.choice("abcdef") for _ in range(rng.randint(0, 8))] for _ in range(rng.randint(1, 6))]
        for weights in tfidf(docs):
            if weights:
                c.true("tfidf vectors have length 1 (trial %d)" % trial, abs(math.sqrt(sum(w * w for w in weights.values())) - 1) <= 1e-12)


def check_pipeline_tfidf(ns, rng, c):
    idf_weights, tfidf = ns["idf_weights"], ns["tfidf"]
    # n = 3: x in all 3 documents, idf = ln(4 / 4) + 1 = 1; y in 1, idf = ln(4 / 2) + 1 = 1 + ln 2.
    a = 1 + LN2
    c.close("idf_weights", idf_weights([["x", "y"], ["x"], ["x"]], ["x", "y"]), [1, a])
    # Counts [1, 1] weighted [1, 1 + ln 2], divided by sqrt(1 + (1 + ln 2)^2).
    length = math.sqrt(1 + a * a)
    c.close("tfidf([1, 1])", tfidf([1, 1], [1, a]), [1 / length, a / length])
    # [3, 0] weighted [2, 5] = [6, 0], length 6: [1, 0]. An all-zero vector stays zero.
    c.close("tfidf([3, 0])", tfidf([3, 0], [2, 5]), [1, 0])
    c.close("tfidf of a zero vector", tfidf([0, 0], [2, 5]), [0, 0])
    for trial in range(30):
        n = rng.randint(1, 6)
        docs = [[rng.choice("abcdef") for _ in range(rng.randint(1, 8))] for _ in range(n)]
        vocabulary = sorted(set(t for doc in docs for t in doc))
        idf = idf_weights(docs, vocabulary)
        for term, weight in zip(vocabulary, idf):
            df = sum(term in doc for doc in docs)
            if df == n:
                # Smoothed: ln((1 + n) / (1 + n)) + 1 = 1 exactly.
                c.true("a term in every document has idf 1 (trial %d)" % trial, abs(weight - 1) <= 1e-12)
            c.true("idf is at least 1 (trial %d)" % trial, weight >= 1 - 1e-12)
        counts = [rng.randint(0, 4) for _ in vocabulary]
        vec = tfidf(counts, idf)
        if any(counts):
            c.true("tfidf vectors have length 1 (trial %d)" % trial, abs(math.sqrt(sum(v * v for v in vec)) - 1) <= 1e-12)
            c.close("tfidf ignores a common scale (trial %d)" % trial, tfidf([3 * k for k in counts], idf), vec, 1e-12)


# ---------------------------------------------------------------- cosine

def check_cosine(ns, rng, c):
    cosine = ns["cosine"]
    # Orthogonal: dot 0.
    c.close("cosine([1, 0], [0, 1])", cosine([1, 0], [0, 1]), 0)
    # dot 3*4 + 4*3 = 24, lengths 5 and 5: 24 / 25.
    c.close("cosine([3, 4], [4, 3])", cosine([3, 4], [4, 3]), 24 / 25)
    # dot 1, lengths sqrt(2) and 1: 1 / sqrt(2).
    c.close("cosine([1, 1], [1, 0])", cosine([1, 1], [1, 0]), 2 ** -0.5)
    # Opposite directions: -1.
    c.close("cosine([1, 2], [-1, -2])", cosine([1, 2], [-1, -2]), -1)
    # A zero vector is defined to score 0.
    c.close("cosine([0, 0], [1, 2])", cosine([0, 0], [1, 2]), 0)
    for trial in range(50):
        size = rng.randint(1, 8)
        u, v = vector(rng, size), vector(rng, size)
        value = cosine(u, v)
        c.true("cosine is in [-1, 1] (trial %d)" % trial, -1 - 1e-12 <= value <= 1 + 1e-12)
        c.close("cosine is symmetric (trial %d)" % trial, cosine(v, u), value, 1e-12)
        c.close("cosine ignores length (trial %d)" % trial, cosine([2.5 * x for x in u], [0.5 * x for x in v]), value, 1e-12)
        c.close("cosine of a vector with itself is 1 (trial %d)" % trial, cosine(u, u), 1, 1e-12)


# ---------------------------------------------------------------- convolution and pooling

IMAGE = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]


def check_conv_valid(ns, rng, c):
    conv = ns["conv2d_valid"]
    # Kernel [[0, 1], [0, 0]] picks image[i][j + 1]: [[2, 3], [5, 6]].
    # A flipped kernel would pick image[i + 1][j] instead: [[4, 5], [7, 8]].
    c.close("conv2d_valid, asymmetric kernel", conv(IMAGE, [[0, 1], [0, 0]]), [[2, 3], [5, 6]])
    # Kernel [[1, 0], [0, -1]]: image[i][j] - image[i + 1][j + 1] = -4 everywhere.
    c.close("conv2d_valid, diagonal difference", conv(IMAGE, [[1, 0], [0, -1]]), [[-4, -4], [-4, -4]])
    # Kernel of ones sums each 2 x 2 window: 1+2+4+5 = 12, 2+3+5+6 = 16, 4+5+7+8 = 24, 5+6+8+9 = 28.
    c.close("conv2d_valid, box sum", conv(IMAGE, [[1, 1], [1, 1]]), [[12, 16], [24, 28]])
    # A 1 x 1 kernel [[2]] doubles the image.
    c.close("conv2d_valid, 1 x 1 kernel", conv(IMAGE, [[2]]), [[2, 4, 6], [8, 10, 12], [14, 16, 18]])
    for trial in range(20):
        h, w, kh, kw = rng.randint(2, 6), rng.randint(2, 6), rng.randint(1, 2), rng.randint(1, 2)
        a, b, kernel = matrix(rng, h, w), matrix(rng, h, w), matrix(rng, kh, kw)
        summed = conv([[x + y for x, y in zip(ra, rb)] for ra, rb in zip(a, b)], kernel)
        separate = [[x + y for x, y in zip(ra, rb)] for ra, rb in zip(conv(a, kernel), conv(b, kernel))]
        c.close("convolution is linear in the image (trial %d)" % trial, summed, separate, 1e-9)


def check_conv_pad_stride(ns, rng, c):
    check_conv_valid(ns, rng, c)
    conv2d = ns["conv2d"]
    # Padding 1 around [[1, 2], [3, 4]] with a 1 x 1 identity kernel returns the padded image.
    c.close("conv2d, pad 1 identity", conv2d([[1, 2], [3, 4]], [[1]], 1, 1), [[0, 0, 0, 0], [0, 1, 2, 0], [0, 3, 4, 0], [0, 0, 0, 0]])
    # Box sum over the padded [[1, 2], [3, 4]]: windows cover
    # {1}=1, {1,2}=3, {2}=2 / {1,3}=4, {1,2,3,4}=10, {2,4}=6 / {3}=3, {3,4}=7, {4}=4.
    c.close("conv2d, pad 1 box sum", conv2d([[1, 2], [3, 4]], [[1, 1], [1, 1]], 1, 1), [[1, 3, 2], [4, 10, 6], [3, 7, 4]])
    # Stride 2 keeps every second position of the stride-1 box sum [[12, 16], [24, 28]]: [[12]].
    c.close("conv2d, stride 2", conv2d(IMAGE, [[1, 1], [1, 1]], 0, 2), [[12]])
    for trial in range(10):
        image, kernel = matrix(rng, 5, 5), matrix(rng, 2, 2)
        c.close("conv2d with pad 0 and stride 1 is conv2d_valid (trial %d)" % trial, conv2d(image, kernel, 0, 1), ns["conv2d_valid"](image, kernel), 1e-12)


def check_pool(ns, rng, c):
    pool = ns["pool2d"]
    # 2 x 2 windows at stride 1: maxima 5, 6, 8, 9; means 12/4, 16/4, 24/4, 28/4.
    c.close("max pool, stride 1", pool(IMAGE, 2, 1, "max"), [[5, 6], [8, 9]])
    c.close("average pool, stride 1", pool(IMAGE, 2, 1, "avg"), [[3, 4], [6, 7]])
    # Stride 2 on 3 x 3: only the window at (0, 0) fits; partial windows are dropped.
    c.close("max pool drops partial windows", pool(IMAGE, 2, 2, "max"), [[5]])
    x = [[1, 3, 2, 0], [4, 2, 1, 5], [0, 1, 7, 2], [3, 3, 1, 1]]
    # Windows {1,3,4,2}, {2,0,1,5}, {0,1,3,3}, {7,2,1,1}: maxima 4, 5, 3, 7; sums 10, 8, 7, 11 over 4.
    c.close("max pool 4 x 4", pool(x, 2, 2, "max"), [[4, 5], [3, 7]])
    c.close("average pool 4 x 4", pool(x, 2, 2, "avg"), [[2.5, 2], [1.75, 2.75]])
    for trial in range(20):
        size, stride = rng.randint(1, 3), rng.randint(1, 3)
        image = matrix(rng, rng.randint(size, 7), rng.randint(size, 7))
        top, mean = pool(image, size, stride, "max"), pool(image, size, stride, "avg")
        c.true("max pool >= average pool (trial %d)" % trial, all(t >= m - 1e-12 for tr, mr in zip(top, mean) for t, m in zip(tr, mr)))
        flat = [[4.5] * len(image[0]) for _ in image]
        c.true("pooling a constant image is constant (trial %d)" % trial, all(v == 4.5 for row in pool(flat, size, stride, "avg") for v in row))


# ---------------------------------------------------------------- business scenarios
#
# Each check works the published problem's first visible case by hand, then
# compares the reference with a second, slower method on small random inputs:
# trying every combination, or replaying the clock one second at a time.

def first_case(slug):
    """The first visible case of a published problem: (input, expected output lines)."""
    with open(os.path.join(ROOT, "problems", "pilot", slug + ".json"), encoding="utf-8") as handle:
        case = next(c for c in json.load(handle)["testCases"] if not c["hidden"])
    return json.loads(case["input"]), case["expectedOutput"].split("\n")


def check_first_case(ns, c, slug, by_hand):
    data, published = first_case(slug)
    c.close("%s: first case" % slug, ns["solve"](data), by_hand)
    c.close("%s: published expected output" % slug, published, by_hand)


def check_llm_bill(ns, rng, c):
    # Prices in cents per million tokens: large 300 / 30 / 1500, small 80 / 8 / 400.
    # refund, 4000 prompt and 200 output: 4000*300 + 200*1500 = 1,200,000 + 300,000 = 1,500,000.
    # The same again 60 s later: 1,500,000 today, free with the 600 s answer cache.
    # summary, 6000 prompt (1000 cached), 500 output, one retry, so the prompt is paid twice:
    #   2 * (5000*300 + 1000*30) + 500*1500 = 2*1,530,000 + 750,000 = 3,810,000.
    # Today 1.5M + 1.5M + 3.81M = 6,810,000 = $0.0681. After the cache 5,310,000.
    # A 40% cut means at most 0.6 * 6,810,000 = 4,086,000. Choices:
    #   refund routed (2 points): 4000*80 + 200*400 = 400,000, saving 1,100,000.
    #   summary trimmed by 2000 (1 point): 2*(3000*300 + 30,000) + 750,000 = 2,610,000, saving 1,200,000.
    #   summary routed (4 points): 2*(5000*80 + 1000*8) + 500*400 = 1,016,000.
    # 1 point: 1,500,000 + 2,610,000 = 4,110,000, too much. 2 points: 400,000 + 3,810,000 = 4,210,000, too much.
    # 3 points: 400,000 + 2,610,000 = 3,010,000. Met.
    check_first_case(ns, c, "biz-llm-bill", [
        "today $0.06810000", "cache $0.05310000", "plan $0.03010000", "points 3", "target met"])
    choose = ns["choose_plan"]
    # Best ratio first takes the 3-point change (30/3 = 10 a point, against 19/2 = 9.5) and
    # stops at 70 + 50 + 50 = 170; the two 2-point ones give 100 + 31 + 31 = 162 for 4 points.
    c.close("choose_plan with a greedy trap", choose([[(0, 100), (3, 70)], [(0, 50), (2, 31)], [(0, 50), (2, 31)]], 4, 0), (4, 162))
    for trial in range(60):
        choices = [[(0, rng.randint(20, 90))] + [(rng.randint(1, 5), rng.randint(1, 90)) for _ in range(rng.randint(1, 3))]
                   for _ in range(rng.randint(1, 5))]
        budget, limit = rng.randint(0, 12), 100 * rng.randint(10, 250)
        plans = [(sum(p for p, _ in combo), sum(cost for _, cost in combo)) for combo in itertools.product(*choices)]
        plans = [plan for plan in plans if plan[0] <= budget]
        on_target = [plan for plan in plans if plan[1] * 100 <= limit]
        want = min(on_target) if on_target else min(plans, key=lambda plan: (plan[1], plan[0]))
        c.close("choose_plan == every combination (trial %d)" % trial, choose(choices, budget, limit), want)


def slow_latency(waits_for, took):
    """The longest chain of waits, found by walking every chain."""
    def chain(name):
        return took[name] + max([chain(other) for other in waits_for[name]] or [0])
    return max(chain(name) for name in waits_for)


def check_latency(ns, rng, c):
    # Three checkouts, so the p95 is number ceil(2.85) = 3: the slowest.
    # auth, cart, stock, price and pay run one after another:
    #   40+60+200+150+90 = 540, 50+80+300+180+110 = 720, 45+70+260+160+100 = 635. p95 720.
    # Fix 3 alone (price cached at 30 ms, 1 day): 420, 50+80+300+30+110 = 570, 505. p95 570, under 600.
    # No other set costs 1 day or less, so it is the answer.
    check_first_case(ns, c, "biz-latency-slo", [
        "before 720", "path auth > cart > stock > price > pay", "fixes 3", "days 1", "after 570"])
    # a then b and d side by side: 10 + 100 = 110 whichever branch is cached alone;
    # caching both at 20 gives 10 + 20 = 30 for 2 days.
    twins = {"target": 50, "stages": [["a", []], ["b", ["a"]], ["d", ["a"]]], "traces": [[10, 100, 100]],
             "fixes": [["cache", "b", 20, 1], ["cache", "d", 20, 1]]}
    c.close("two fixes that only help together", ns["solve"](twins), ["before 110", "path a > b", "fixes 1 2", "days 2", "after 30"])
    # Nearest rank: number 19 of 1..20 is 19, number 20 of 1..21 (ceil 19.95) is 20.
    c.close("p95 of 1..20", ns["p95"](list(range(20, 0, -1))), 19)
    c.close("p95 of 1..21", ns["p95"](list(range(1, 22))), 20)
    for trial in range(40):
        names = "abcdef"[: rng.randint(2, 6)]
        waits = {name: [other for other in names[:i] if rng.random() < 0.5] for i, name in enumerate(names)}
        traces = [{name: rng.randint(1, 60) for name in names} for _ in range(rng.randint(1, 25))]
        fixes = []
        for _ in range(rng.randint(0, 4)):
            stage = rng.choice(names)
            if waits[stage] and rng.random() < 0.5:
                fixes.append(["parallel", stage, rng.choice(waits[stage]), rng.randint(1, 3)])
            else:
                fixes.append(["cache", stage, rng.randint(1, 30), rng.randint(1, 3)])
        target = rng.randint(20, 160)

        def after(numbers):
            changed, slow = {name: set(others) for name, others in waits.items()}, []
            for number in numbers:
                if fixes[number - 1][0] == "parallel":
                    changed[fixes[number - 1][1]].discard(fixes[number - 1][2])
            for took in traces:
                took = dict(took)
                for number in numbers:
                    kind, stage, ms, _ = fixes[number - 1]
                    if kind == "cache":
                        took[stage] = min(took[stage], ms)
                slow.append(slow_latency(changed, took))
            # The nearest-rank p95 is the smallest latency that at least 95% do not exceed.
            return min(ms for ms in slow if 100 * sum(other <= ms for other in slow) >= 95 * len(slow))

        everything = list(range(1, len(fixes) + 1))
        sets = [list(s) for size in range(len(fixes) + 1) for s in itertools.combinations(everything, size)]
        good = [(sum(fixes[n - 1][3] for n in s), after(s), s) for s in sets if after(s) <= target]
        chosen = min(good)[2] if good else everything
        label = (" ".join(map(str, chosen)) or "none") if good else "impossible"
        got = ns["solve"]({"target": target, "stages": [[n, waits[n]] for n in names], "traces": [[t[n] for n in names] for t in traces], "fixes": fixes})
        want = ["before %d" % after([]), "fixes " + label, "days %d" % sum(fixes[n - 1][3] for n in chosen), "after %d" % after(chosen)]
        c.close("latency == every set of fixes (trial %d)" % trial, [got[0]] + got[2:], want)
        path = got[1][len("path "):].split(" > ")
        c.true("the path is a chain of waits (trial %d)" % trial, not waits[path[0]] and all(a in waits[b] for a, b in zip(path, path[1:])))
        c.true("the path adds up to the p95 (trial %d)" % trial, any(sum(took[n] for n in path) == slow_latency(waits, took) == after([]) for took in traces))


def slow_replay(data, policy):
    """The statement's rules, one second at a time."""
    base, cap, attempts = policy
    jobs = [{"wants": arrival, "last": arrival + patience, "tries": 0} for arrival, patience in data["jobs"]]
    calls, delivered, t = [], 0, 0
    while any(job["wants"] is not None for job in jobs):
        for job in jobs:
            if job["wants"] is None or job["wants"] > t:
                continue
            if t > job["last"] or (len(calls) + 1) * data["price"] > data["budget"]:
                job["wants"] = None
            elif sum(call > t - data["window"] for call in calls) < data["limit"]:
                calls.append(t)
                job["tries"] += 1
                if any(start <= t < end for start, end in data["outages"]):
                    job["wants"] = t + min(cap, base * 2 ** (job["tries"] - 1)) if job["tries"] < attempts else None
                else:
                    delivered += 1
                    job["wants"] = None
        t += 1
    return delivered, calls


def check_retry(ns, rng, c):
    # At most 4 calls in any 10 s, outage during seconds 0-5, jobs arriving at 0, 0 and 3.
    # Policy 1 waits 1, then 2: calls at 0, 0 (fail) and 1, 1 (fail) fill the limit. Everyone waits
    #   until 10, when the calls at 0 stop counting: jobs 1 and 2 at 10, then job 3 at 11, when the
    #   calls at 1 stop counting. 3 delivered with 7 calls.
    # Policy 2 waits 8: calls at 0, 0 and 3 fail. Job 1 calls at 8 (the 4th call); job 2 has no room
    #   until 10; job 3 calls at 3 + 8 = 11. 3 delivered with 6 calls, 6 * 5 = 30 paise.
    check_first_case(ns, c, "biz-retry-policy", ["policy 1 delivered 3 calls 7", "policy 2 delivered 3 calls 6", "choose 2 cost 30"])
    # 2 calls in any 10 s and jobs at 8, 9, 10, 11: calls at 8 and 9, then 18 and 19.
    # A counter that resets at second 10 would let all four through at once.
    data = {"limit": 2, "window": 10, "price": 1, "budget": 99, "outages": [], "jobs": [[8, 50], [9, 50], [10, 50], [11, 50]]}
    c.close("the limit rolls", ns["replay"](data, [1, 1, 1]), (4, [8, 9, 18, 19]))
    for trial in range(60):
        start = rng.randint(0, 15)
        data = {"limit": rng.randint(1, 4), "window": rng.randint(1, 9), "price": 3, "budget": rng.randint(0, 90),
                "outages": [[start, start + rng.randint(1, 12)]],
                "jobs": [[rng.randint(0, 20), rng.randint(0, 25)] for _ in range(rng.randint(0, 9))]}
        policy = [rng.randint(1, 5), rng.randint(1, 12), rng.randint(1, 4)]
        delivered, calls = ns["replay"](data, policy)
        c.close("replay == second by second (trial %d)" % trial, (delivered, calls), slow_replay(data, policy))
        c.true("no window holds more than the limit (trial %d)" % trial,
               all(sum(t - data["window"] < call <= t for call in calls) <= data["limit"] for t in calls))


def check_clean(ns, rng, c):
    # Rows 1 and 2 both clean to phone 9845012345 (91 and 0 dropped), so they are one person. Row 2 is
    #   newer (11 April against 7 March): its name, phone, date and Rs. 7,00,000 = 700000 win, and the
    #   email comes from row 1 because row 2 has none.
    # Row 3 has an email with no dot after the @ and a 5-digit phone: rejected.
    # Row 4 has no phone and no pay. Filled: 5 + 3 = 8 of 10 fields = 80%, under the goal of 85%.
    check_first_case(ns, c, "biz-clean-applicants", [
        "Asha Rao|a.one@mail.com|9845012345|2026-04-11|700000", "Neha Iyer|neha@mail.com|-|2026-04-09|-",
        "rows 4", "rejected 1", "people 2", "complete 80%", "goal missed"])
    # 6.5 lakh = 6.5 * 100000; 10.05 lakh = 1005000; two decimals at most.
    for text, want in [("6.5 LPA", "650000"), ("10.05lpa", "1005000"), ("Rs. 6,50,000", "650000"), ("1.234 LPA", None), ("ask", None)]:
        c.close("clean_pay(%r)" % text, ns["clean_pay"](text) or "empty", want or "empty")
    # 2028 is a leap year, 2026 is not; day comes first with slashes.
    for text, want in [("7/3/2026", "2026-03-07"), ("29 feb 2028", "2028-02-29"), ("29/02/2026", None), ("2026-13-01", None)]:
        c.close("clean_date(%r)" % text, ns["clean_date"](text) or "empty", want or "empty")
    for trial in range(80):
        rows = [[None, rng.choice([None] + list("abcdef")), rng.choice([None] + list("123456")), None, None] for _ in range(rng.randint(0, 9))]
        rows = [row for row in rows if row[1] or row[2]]
        # Flood each group outwards from its first row until nothing new is linked.
        want, seen = [], set()
        for start in range(len(rows)):
            if start in seen:
                continue
            group = {start}
            while True:
                linked = {j for j, row in enumerate(rows) for i in group if (row[1] and row[1] == rows[i][1]) or (row[2] and row[2] == rows[i][2])}
                if linked <= group:
                    break
                group |= linked
            seen |= group
            want.append(sorted(group))
        c.close("group_people == flood fill (trial %d)" % trial, [sorted(group) for group in ns["group_people"](rows)], want)


def check_ticket(ns, rng, c):
    # Tickets 4, 6, 10, 2 (22 in all), rate 8, Rs. 50 each. Hour 2 always loses 10 - 8 = 2: Rs. 100.
    # An empty hour costs 200, 300, 400, 100. Bookings on top of that:
    #   none: 1000. Shift 2 (hours 1-3, 600): 600 + 200 = 800. Shift 1 (hours 0-1, 350): 350 + 500 = 850.
    #   Shifts 1 and 3 (hour 2, 300): 650 + 100 = 750, the lowest; shifts 1 and 2: 950.
    # Total 100 + 750 = 850; 850 / 22 = 38.636...; at most 40 * 22 = 880, so the target is met.
    check_first_case(ns, c, "biz-cost-per-ticket", ["total 850", "per ticket 38.64", "shifts 2", "target met"])
    cheapest = ns["cheapest_booking"]
    # Four hours worth 100 each. The middle shift saves 200 for 90 (2.2 a rupee), but the outer hours
    # then cost 100 + 100: 290. The two outer shifts cover everything for 100 + 100 = 200.
    c.close("cheapest_booking with a greedy trap", cheapest([100] * 4, [[1, 3, 90], [0, 2, 100], [2, 4, 100]]), (200, 2))
    # 1 / 3 = 0.333..., 1 / 200 = 0.005 rounds up to 0.01.
    c.close("per_ticket", [ns["per_ticket"](1, 3), ns["per_ticket"](1, 200), ns["per_ticket"](0, 0)], ["0.33", "0.01", "0.00"])
    for trial in range(60):
        hours = rng.randint(1, 8)
        saved = [rng.randint(0, 9) for _ in range(hours)]
        shifts = []
        for _ in range(rng.randint(0, 7)):
            start = rng.randrange(hours)
            shifts.append([start, rng.randint(start + 1, hours), rng.randint(1, 20)])
        want = min((sum(shift[2] for shift in booked) + sum(value for hour, value in enumerate(saved) if not any(s <= hour < e for s, e, _ in booked)), size)
                   for size in range(len(shifts) + 1) for booked in itertools.combinations(shifts, size))
        c.close("cheapest_booking == every booking (trial %d)" % trial, cheapest(saved, shifts), want)


# (label, slug, stage, check)
CHECKS = [
    ("ml-softmax-stable", "ml-softmax-stable", None, check_ml_softmax),
    ("nlp-suffix-stemmer", "nlp-suffix-stemmer", None, check_stemmer),
    ("nlp-tfidf", "nlp-tfidf", None, check_l1_tfidf),
    ("staged-tiny-cnn stage 1", "staged-tiny-cnn", 1, check_conv_valid),
    ("staged-tiny-cnn stage 2", "staged-tiny-cnn", 2, check_conv_pad_stride),
    ("staged-tiny-cnn stage 3", "staged-tiny-cnn", 3, check_pool),
    ("staged-tiny-transformer stage 4", "staged-tiny-transformer", 4, check_attention),
    ("staged-tiny-transformer stage 5", "staged-tiny-transformer", 5, check_masked_attention),
    ("staged-tiny-transformer stage 8", "staged-tiny-transformer", 8, check_layer_norm),
    ("staged-nlp-search-pipeline stage 3", "staged-nlp-search-pipeline", 3, check_stemmer),
    ("staged-nlp-search-pipeline stage 6", "staged-nlp-search-pipeline", 6, check_pipeline_tfidf),
    ("staged-nlp-search-pipeline stage 7", "staged-nlp-search-pipeline", 7, check_cosine),
    ("biz-llm-bill", "biz-llm-bill", None, check_llm_bill),
    ("biz-latency-slo", "biz-latency-slo", None, check_latency),
    ("biz-retry-policy", "biz-retry-policy", None, check_retry),
    ("biz-clean-applicants", "biz-clean-applicants", None, check_clean),
    ("biz-cost-per-ticket", "biz-cost-per-ticket", None, check_ticket),
]


def run(check, ns, label):
    checker = Checker()
    try:
        check(ns, random.Random(label), checker)
    except Exception as error:  # a fixture that crashes has failed the check
        checker.failures.append("raised %s: %s" % (type(error).__name__, error))
    return checker.failures


def main():
    report = {"checked": [], "lazyRejected": [], "failures": []}
    for label, slug, stage, check in CHECKS:
        failures = run(check, load(slug, stage, "reference"), label)
        if failures:
            report["failures"].extend("%s: %s" % (label, failure) for failure in failures)
        else:
            report["checked"].append(label)
        if run(check, load(slug, stage, "lazy"), label):
            report["lazyRejected"].append(label)
        else:
            report["failures"].append("%s: the lazy fixture passed every known value and invariant" % label)
    print(json.dumps(report, indent=2))
    return 1 if report["failures"] else 0


if __name__ == "__main__":
    sys.exit(main())

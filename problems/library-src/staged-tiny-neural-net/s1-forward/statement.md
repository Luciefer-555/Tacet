Implement the forward pass of the network `h = relu(X W1 + b1)`,
`p = softmax(h W2 + b2)`.

Input: one JSON object on stdin with the parameters and a batch:
`{"W1": [[...]], "b1": [...], "W2": [[...]], "b2": [...], "X": [[...]]}`.
`X` is `n x d` (one example per row), `W1` is `d x h`, `b1` has `h` values,
`W2` is `h x c` and `b2` has `c` values. All sizes are at least 1.

- `z1 = X W1 + b1` (the bias is added to every row), `h = relu(z1)` with
  `relu(v) = v` for `v > 0` and `0` otherwise.
- `z2 = h W2 + b2`, and `p` is the softmax of each row of `z2`. Logits can be
  large, so compute softmax stably (subtract the row maximum first).

Write `forward(params, X)` returning a dict with `z1`, `h`, `z2` and `p`; the
next stages use all four.

Output: the probability matrix `p`, one row per line, values separated by single
spaces and printed with `fmt`.

@@EXAMPLE@@

At most 150 examples, 10 features, 12 hidden units and 5 classes.

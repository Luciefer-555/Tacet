Every encoder block ends with a position-wise feed-forward network: the same
two-layer network applied to each token's row on its own.

Input: `{"X": [[...]], "W1": [[...]], "b1": [...], "W2": [[...]], "b2": [...]}`.
`X` is `n x d`, `W1` is `d x f`, `b1` has `f` values, `W2` is `f x d`, `b2`
has `d` values.

    FFN(X) = ReLU(X W1 + b1) W2 + b2

where the bias is added to every row and `ReLU(v) = max(0, v)` elementwise.

Write `add_bias(M, b)` and `feed_forward(X, W1, b1, W2, b2)`, using your
`matmul`.

Output: the `n x d` result, one row per line, printed with `fmt`.

@@EXAMPLE@@

`n <= 32`, `d <= 16`, `f <= 64`.

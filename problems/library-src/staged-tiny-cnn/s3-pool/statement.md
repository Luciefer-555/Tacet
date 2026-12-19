Implement 2D pooling, which shrinks a feature map by summarising each window.

Input: `{"x": [[...]], "size": 2, "stride": 2, "mode": "max"}`. `mode` is `"max"`
or `"avg"`, and `1 <= size <= min(H, W)`, `stride >= 1`.

A window of `size x size` starts at every row and column that is a multiple of
`stride` and fits **completely** inside `x`; windows that would run past the
right or bottom edge are dropped. The output has `(H - size) // stride + 1` rows
and `(W - size) // stride + 1` columns. Each output value is the window's
maximum (`"max"`) or its mean over all `size * size` values (`"avg"`).

Write `pool2d(x, size, stride, mode)`.

Output: a line with the output's row and column counts, then the output rows,
values printed with `fmt`.

@@EXAMPLE@@

Inputs have at most 60 x 60 values.

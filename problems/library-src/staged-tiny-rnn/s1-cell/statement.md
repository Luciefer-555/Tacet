Implement one step of a recurrent cell: `h_new = tanh(Wx x + Wh h + b)`.

Input: one JSON object on stdin, `{"Wx": [[...]], "Wh": [[...]], "b": [...], "x": [...], "h": [...]}`.
`Wx` is `H x D`, `Wh` is `H x H`, `b` and `h` have `H` values and `x` has `D`
values, with `H, D >= 1`.

`Wx x` is the matrix-vector product: entry `i` is the dot product of row `i` of
`Wx` with `x`. The same goes for `Wh h`. Apply `tanh` (`math.tanh`) to every
entry of the sum.

Write `rnn_cell(Wx, Wh, b, x, h)` returning the new state as a list.

Output: the new state on one line, values separated by single spaces and
printed with `fmt`.

@@EXAMPLE@@

At most 40 hidden units and 40 inputs.

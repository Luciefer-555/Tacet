Unroll the cell over a whole sequence.

Input: `{"Wx": [[...]], "Wh": [[...]], "b": [...], "xs": [[...], ...], "h0": [...]}`.
`xs` holds `T >= 1` input vectors, one per time step, and `h0` is the initial
state.

`h_1 = cell(x_1, h0)`, `h_2 = cell(x_2, h_1)`, and so on: each step receives the
state the previous step produced.

Write `rnn_forward(Wx, Wh, b, xs, h0)` returning the list `[h_1, ..., h_T]`.

Output: the states `h_1` to `h_T`, one per line, values separated by single
spaces and printed with `fmt`.

@@EXAMPLE@@

At most 200 time steps, 10 hidden units and 8 inputs.

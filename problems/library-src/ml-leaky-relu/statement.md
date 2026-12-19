Leaky ReLU keeps a small slope `alpha` for negative inputs, so a unit that goes
negative still receives some gradient.

Input: one JSON object on stdin:
`{"alpha": 0.01, "x": [...], "upstream": [...]}`. `x` holds the layer inputs and
`upstream` the gradient arriving from the next layer, one value per input, in
the same order. `0 <= alpha < 1`. There is at least one value.

Compute, for each position `i`:

- forward: `x[i]` when `x[i] > 0`, otherwise `alpha * x[i]`;
- backward: `upstream[i]` when `x[i] > 0`, otherwise `alpha * upstream[i]`.
  At exactly `x[i] = 0` the slope is `alpha`.

Output: two lines, the forward values then the backward values, separated by
single spaces and printed with the `fmt` helper in the starter code.

@@EXAMPLE@@

At most 5,000 values. Use only the Python standard library.

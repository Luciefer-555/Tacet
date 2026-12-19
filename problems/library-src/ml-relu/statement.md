A ReLU layer passes positive activations through and zeroes the rest. During
backpropagation the layer also needs a mask that says which inputs let the
gradient through.

Input: one JSON object on stdin, `{"x": [[...], ...]}`, a batch of activations
with one row per example. Every row has at least one number.

Compute, element by element:

- `relu(v) = v` when `v > 0`, otherwise `0`;
- `mask(v) = 1` when `v > 0`, otherwise `0`. The derivative of ReLU at exactly
  `0` is taken as `0`.

Output: the ReLU rows, one row per line, values separated by single spaces and
printed with the `fmt` helper in the starter code (six decimals, never
`-0.000000`). Then a line containing `---`. Then the mask rows as `0`/`1`
integers, one row per line.

@@EXAMPLE@@

Batches have at most 4,000 numbers. Use only the Python standard library.

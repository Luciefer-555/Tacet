Backpropagate the mean cross-entropy loss through the network.

Input: the same object as stage 2 (parameters, `X` and `y`).

With `n` examples, `onehot(y)` the `n x c` matrix with a `1` at each true class,
and the stage 1 cache:

- `dz2 = (p - onehot(y)) / n`;
- `dW2 = h^T dz2`, and `db2` is the column sums of `dz2`;
- `dh = dz2 W2^T`, and `dz1 = dh` where `z1 > 0`, `0` elsewhere (the ReLU
  derivative at exactly `0` is `0`);
- `dW1 = X^T dz1`, and `db1` is the column sums of `dz1`.

Write `backward(params, X, y, cache)` returning a dict with keys `W1`, `b1`,
`W2`, `b2` holding those gradients.

Output: `dW1` (one row per line), a line `---`, `db1` on one line, a line `---`,
`dW2` (one row per line), a line `---`, and `db2` on one line. Separate values
with single spaces and print them with `fmt`.

@@EXAMPLE@@

Sizes are as in stage 1.

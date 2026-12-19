Binary logistic regression predicts `p = sigmoid(z)` with `z = X . w + b`, and is
trained by gradient descent on the mean binary cross-entropy. Real feature
values are not always well scaled, so logits can reach the hundreds and the
loss must still be computed without overflow or `log(0)`.

Input: one JSON object on stdin:
`{"X": [[...], ...], "y": [...], "w": [...], "b": 0.0, "lr": 0.1}`. `X` has
`n >= 1` rows of `d >= 1` features, each label in `y` is `0` or `1`, and `lr > 0`.

Definitions, with `z_i = X_i . w + b`:

- `loss = (1 / n) * sum(log(1 + e^(z_i)) - y_i * z_i)`, which equals the usual
  `-(y log p + (1 - y) log(1 - p))` but has no `log(0)` in it. Compute
  `log(1 + e^z)` as `max(z, 0) + log(1 + e^(-|z|))`.
- `grad_w[j] = (1 / n) * sum((sigmoid(z_i) - y_i) * X_i[j])` and
  `grad_b = (1 / n) * sum(sigmoid(z_i) - y_i)`, both computed from the
  parameters before the step.
- The step: `w = w - lr * grad_w`, `b = b - lr * grad_b`.

Output: four lines: the loss before the step, the new `w` (values separated by
single spaces), the new `b`, and the loss after the step. Print every number
with the `fmt` helper in the starter code.

@@EXAMPLE@@

At most 300 rows and 3,000 numbers in `X`. Use only the Python standard library.

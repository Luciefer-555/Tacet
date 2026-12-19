A linear regression model predicts `y_hat = X . w + b`. Training it needs the
loss and the gradient of the loss with respect to every parameter.

Input: one JSON object on stdin: `{"X": [[...], ...], "y": [...], "w": [...], "b": 0.0}`.
`X` has `n >= 1` rows of `d >= 1` features, `y` has `n` targets and `w` has `d`
weights.

With residuals `r_i = (X_i . w + b) - y_i`:

- `loss = (1 / n) * sum(r_i ^ 2)`, the mean squared error (no factor of 1/2);
- `grad_w[j] = (2 / n) * sum(r_i * X_i[j])`;
- `grad_b = (2 / n) * sum(r_i)`.

Output: three lines: the loss, the `d` values of `grad_w` separated by single
spaces, and `grad_b`. Print every number with the `fmt` helper in the starter
code.

@@EXAMPLE@@

At most 400 rows and 3,600 numbers in `X`. Use only the Python standard library.

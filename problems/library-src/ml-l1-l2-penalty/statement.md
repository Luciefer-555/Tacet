Elastic-net regularisation adds an L1 term and an L2 term to a model's loss to
keep its weights small. By convention the biases are not penalised: shrinking a
bias does nothing to stop overfitting.

Input: one JSON object on stdin:
`{"weights": [[...], ...], "biases": [...], "l1": 0.01, "l2": 0.1}`. `weights` is
a matrix with at least one row and one column, `l1 >= 0` and `l2 >= 0`.

Compute, over the weights only:

- `penalty = l1 * sum(|w|) + (l2 / 2) * sum(w * w)`;
- the gradient of the penalty with respect to each weight,
  `l1 * sign(w) + l2 * w`, where `sign(0) = 0`.

Output: the penalty on the first line, then the gradient matrix, one row per
line, values separated by single spaces. Print every number with the `fmt`
helper in the starter code.

@@EXAMPLE@@

At most 4,000 weights. Use only the Python standard library.

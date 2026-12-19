Read an output from every hidden state and score the whole sequence.

Input: the stage 2 object plus `"Wy": [[...]], "by": [...]` and `"ys": [[...], ...]`.
`Wy` is `O x H`, `by` has `O` values (`O >= 1`), and `ys` holds one target vector
of `O` values per time step.

- The output at step `t` is `y_t = Wy h_t + by`, with the same `Wy` and `by` at
  every step.
- The loss is the mean squared error over every output value at every step:
  `loss = (1 / (T * O)) * sum_t sum_o (y_t[o] - ys_t[o])^2`.

Write `sequence_outputs(Wy, by, states)` and `sequence_loss(outputs, targets)`.

Output: the loss on the first line, then the outputs `y_1` to `y_T`, one per
line. Print every number with `fmt`, separated by single spaces.

@@EXAMPLE@@

At most 150 time steps, 8 hidden units, 6 inputs and 3 outputs.

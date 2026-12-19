Train the network: repeat the stage 4 step for a number of epochs and report
progress.

Input: the stage 4 object plus `"epochs": 30` (at least 1) and
`"report_every": 10` (at least 1).

- Each epoch is one `train_step` on the whole batch, starting from the
  parameters the previous epoch produced.
- At every epoch `e` (counting from `0`) with `e % report_every == 0`, record the
  loss returned by that epoch's step, which is the loss before its update.
- After the last epoch, compute the loss of the final parameters and the
  accuracy: how many examples have `argmax(p_row) == y` (on a tie, the lowest
  class index wins).

Write `train(params, X, y, lr, epochs, report_every)` returning
`(reported, final_params)`, where `reported` is a list of `(epoch, loss)`.

Output: one line `epoch E loss L` per recorded epoch, then `final loss L`, then
`accuracy K/N`. Print losses with `fmt`.

@@EXAMPLE@@

At most 180 examples and 40 epochs.

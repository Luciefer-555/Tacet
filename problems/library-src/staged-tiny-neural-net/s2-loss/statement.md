Add the loss. The network is trained to minimise the mean cross-entropy between
its predicted distribution and the true class.

Input: the stage 1 object plus `"y": [...]`, one class index (`0` to `c - 1`) per
row of `X`.

For one example with logits `z` (a row of `z2`) and true class `k`:
`loss = log(sum_j e^(z_j)) - z_k`, which is `-log p_k` written so it never
takes `log(0)`. Compute `log(sum_j e^(z_j))` stably as `m + log(sum_j e^(z_j - m))`
with `m` the row maximum: a confidently wrong network can put a probability of
exactly `0.0` on the true class, and the loss must still come out finite.

Write `cross_entropy(z2, y)` returning the mean loss over the batch.

Output: the mean loss on one line, printed with `fmt`.

@@EXAMPLE@@

Sizes are as in stage 1.

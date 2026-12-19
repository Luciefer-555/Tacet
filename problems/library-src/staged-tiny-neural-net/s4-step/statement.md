Take one step of gradient descent.

Input: the stage 2 object plus `"lr": 0.1`, the learning rate (`lr >= 0`).

Compute the loss and every gradient from the current parameters, then move each
parameter: `W = W - lr * dW` for `W1`, `b1`, `W2` and `b2`. All four gradients
must come from the parameters as they were before the step; updating one layer
and then recomputing another layer's gradient with it is a different, wrong
algorithm.

Write `train_step(params, X, y, lr)` returning `(loss_before, new_params)`.

Output: the loss before the step, the loss after the step (with the new
parameters), then the new `W1`, `b1`, `W2` and `b2` in the stage 3 layout
(blocks separated by `---` lines). Print every number with `fmt`.

@@EXAMPLE@@

Sizes are as in stage 1.

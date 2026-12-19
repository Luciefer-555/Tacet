Compute the gradient of the stage 3 loss with respect to every parameter, by
backpropagation through time.

Input: the stage 3 object (`Wx`, `Wh`, `b`, `Wy`, `by`, `xs`, `h0`, `ys`).

Run the forward pass, then walk the steps backwards from `t = T` to `t = 1`,
with `scale = 2 / (T * O)` and `dh_next` starting as zeros:

- `dy_t = scale * (y_t - ys_t)`;
- `dWy += dy_t h_t^T` (an outer product) and `dby += dy_t`;
- `dh = Wy^T dy_t + dh_next`: the gradient reaching `h_t` comes from its own
  output and from step `t + 1`;
- `dz = dh * (1 - h_t^2)`, element by element (the tanh derivative);
- `dWx += dz x_t^T`, `dWh += dz h_(t-1)^T` (with `h_0` the initial state), and
  `db += dz`;
- `dh_next = Wh^T dz`.

Write `bptt(params, xs, h0, ys)` returning a dict with keys `Wx`, `Wh`, `b`,
`Wy`, `by`.

Output: `dWx` (one row per line), `---`, `dWh` (one row per line), `---`, `db`
on one line, `---`, `dWy` (one row per line), `---`, `dby` on one line. Print
every number with `fmt`, separated by single spaces.

@@EXAMPLE@@

At most 80 time steps, 8 hidden units, 6 inputs and 2 outputs.

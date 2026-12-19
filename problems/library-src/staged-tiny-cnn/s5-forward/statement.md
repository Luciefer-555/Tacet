Put the pieces together into the forward pass of a one-layer CNN classifier.

Input: one JSON object:
`{"image": [[[...]]], "filters": [[[[...]]]], "biases": [...], "pad": 1, "dense": [[...]], "dense_bias": [...]}`.

- `image` is `C x H x W`.
- `filters` is `F x C x k x k`: each of the `F` filters has one `k x k` kernel
  per input channel, and `biases` has one value per filter.
- `dense` is `N x K`, where `N` is the length of the flattened pooled maps, and
  `dense_bias` has `K` values. The input guarantees these sizes match.

Steps:

1. For each filter `f`, its feature map is the sum over input channels `c` of
   `conv2d(image[c], filters[f][c], pad, 1)`, plus `biases[f]` at every position.
2. Apply ReLU to every feature map.
3. Max-pool every map with `size = 2`, `stride = 2`.
4. Flatten the `F` pooled maps channel-major.
5. `logits[k] = sum_i flat[i] * dense[i][k] + dense_bias[k]`.

Write `cnn_forward(data)` returning the logits.

Output: the logits on one line, printed with `fmt`, then a line `class K` with
the index of the largest logit (on a tie, the lowest index).

@@EXAMPLE@@

At most 3 channels of 14 x 14, 4 filters of 3 x 3 and 3 classes.

Add zero padding and a stride to your convolution.

Input: `{"image": [[...]], "kernel": [[...]], "pad": 1, "stride": 2}` with
`pad >= 0`, `stride >= 1`, and a kernel no larger than the padded image.

- Padding surrounds the image with `pad` rows of zeros above and below and `pad`
  columns of zeros on the left and right.
- With stride `s`, the kernel visits only the padded-image positions whose row
  and column are multiples of `s`. The output therefore has
  `(H + 2 * pad - kh) // s + 1` rows and `(W + 2 * pad - kw) // s + 1` columns.

Write `conv2d(image, kernel, pad, stride)`, reusing `conv2d_valid`.

Output: a line with the output's row and column counts, separated by a space,
then the output rows, values printed with `fmt`.

@@EXAMPLE@@

Images have at most 40 x 40 pixels.

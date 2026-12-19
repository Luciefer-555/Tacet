Implement a valid 2D convolution of one image with one kernel, the operation at
the heart of every convolutional layer.

Input: one JSON object on stdin, `{"image": [[...]], "kernel": [[...]]}`. The image
is `H x W`, the kernel `kh x kw`, with `1 <= kh <= H` and `1 <= kw <= W`.

The output is `(H - kh + 1) x (W - kw + 1)`, and
`out[i][j] = sum over a, b of image[i + a][j + b] * kernel[a][b]`. The kernel is
used as given, not flipped (strictly this is cross-correlation, and it is what
CNN layers compute).

Write `conv2d_valid(image, kernel)`.

Output: the output rows, one per line, values separated by single spaces and
printed with `fmt`.

@@EXAMPLE@@

Images have at most 60 x 60 pixels and kernels at most 7 x 7.

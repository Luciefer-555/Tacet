def pad_image(image, pad):
    width = len(image[0]) + 2 * pad
    padded = [[0] * width for _ in range(pad)]
    padded += [[0] * pad + list(row) + [0] * pad for row in image]
    padded += [[0] * width for _ in range(pad)]
    return padded


def conv2d(image, kernel, pad, stride):
    full = conv2d_valid(pad_image(image, pad), kernel)
    # A strided convolution is the stride-1 result sampled every `stride` rows and columns.
    return [row[::stride] for row in full[::stride]]

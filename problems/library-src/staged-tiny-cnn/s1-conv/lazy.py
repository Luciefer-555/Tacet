def conv2d_valid(image, kernel):
    kh, kw = len(kernel), len(kernel[0])
    rows, cols = len(image) - kh + 1, len(image[0]) - kw + 1
    return [
        [sum(image[i + a][j + b] * kernel[kh - 1 - a][kw - 1 - b] for a in range(kh) for b in range(kw)) for j in range(cols)]
        for i in range(rows)
    ]

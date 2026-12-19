def add_maps(a, b):
    return [[x + y for x, y in zip(row_a, row_b)] for row_a, row_b in zip(a, b)]


def feature_map(image, kernels, bias, pad):
    total = conv2d(image[0], kernels[0], pad, 1)
    for channel, kernel in zip(image[1:], kernels[1:]):
        total = add_maps(total, conv2d(channel, kernel, pad, 1))
    return [[v + bias for v in row] for row in total]


def cnn_forward(data):
    pooled = []
    for kernels, bias in zip(data["filters"], data["biases"]):
        fmap = feature_map(data["image"], kernels, bias, data["pad"])
        fmap = [[v if v > 0 else 0 for v in row] for row in fmap]
        pooled.append(pool2d(fmap, 2, 2, "max"))
    flat = flatten(pooled)
    dense, dense_bias = data["dense"], data["dense_bias"]
    return [sum(flat[i] * dense[i][k] for i in range(len(flat))) + dense_bias[k] for k in range(len(dense_bias))]

def pool2d(x, size, stride, mode):
    rows = -(-(len(x) - size) // stride) + 1
    cols = -(-(len(x[0]) - size) // stride) + 1
    out = []
    for i in range(rows):
        row = []
        for j in range(cols):
            window = [x[i * stride + a][j * stride + b] for a in range(size) for b in range(size)
                      if i * stride + a < len(x) and j * stride + b < len(x[0])]
            row.append(max(window) if mode == "max" else sum(window) / len(window))
        out.append(row)
    return out

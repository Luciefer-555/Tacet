def positional_encoding(n, d):
    pe = []
    for pos in range(n):
        row = []
        for j in range(d):
            # Columns 2i and 2i + 1 share the frequency 1 / 10000 ** (2i / d).
            angle = pos / 10000 ** ((j - j % 2) / d)
            row.append(math.sin(angle) if j % 2 == 0 else math.cos(angle))
        pe.append(row)
    return pe


def add_positions(x):
    pe = positional_encoding(len(x), len(x[0]))
    return [[a + b for a, b in zip(row, pe_row)] for row, pe_row in zip(x, pe)]

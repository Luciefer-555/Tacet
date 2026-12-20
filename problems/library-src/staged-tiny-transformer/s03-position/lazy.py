def positional_encoding(n, d):
    half = d // 2
    pe = []
    for pos in range(n):
        sines = [math.sin(pos / 10000 ** (2 * i / d)) for i in range(half)]
        cosines = [math.cos(pos / 10000 ** (2 * i / d)) for i in range(half)]
        pe.append(sines + cosines)
    return pe


def add_positions(x):
    pe = positional_encoding(len(x), len(x[0]))
    return [[a + b for a, b in zip(row, pe_row)] for row, pe_row in zip(x, pe)]

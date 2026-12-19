def flatten(maps):
    return [maps[c][h][w] for h in range(len(maps[0])) for w in range(len(maps[0][0])) for c in range(len(maps))]


def locate(q, channels, height, width):
    """Return (c, h, w) of flat position q."""
    return q % channels, q // (width * channels), (q // channels) % width

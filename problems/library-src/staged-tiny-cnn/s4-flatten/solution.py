def flatten(maps):
    return [value for channel in maps for row in channel for value in row]


def locate(q, channels, height, width):
    """Return (c, h, w) of flat position q."""
    return q // (height * width), (q // width) % height, q % width

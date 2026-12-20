def cosine(u, v):
    dot = sum(a * b for a, b in zip(u, v))
    length_u = math.sqrt(sum(a * a for a in u))
    length_v = math.sqrt(sum(b * b for b in v))
    if length_u == 0 or length_v == 0:
        return 0.0
    return dot / (length_u * length_v)

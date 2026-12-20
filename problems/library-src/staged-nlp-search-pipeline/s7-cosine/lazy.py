def cosine(u, v):
    # No guard for an all-zero vector: divides by zero.
    dot = sum(a * b for a, b in zip(u, v))
    return dot / (math.sqrt(sum(a * a for a in u)) * math.sqrt(sum(b * b for b in v)))

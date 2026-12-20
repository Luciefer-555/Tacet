def embed(ids, table):
    d = len(table[0])
    scale = math.sqrt(d)
    return [[0.0] * d if token == PAD_ID else [v * scale for v in table[token]] for token in ids]

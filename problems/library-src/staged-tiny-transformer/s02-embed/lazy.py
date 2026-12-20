def embed(ids, table):
    scale = math.sqrt(len(table[0]))
    return [[v * scale for v in table[token]] for token in ids]

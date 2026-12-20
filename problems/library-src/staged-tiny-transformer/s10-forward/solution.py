def mean_pool(X, ids):
    kept = [row for row, token in zip(X, ids) if token != PAD_ID]
    if not kept:
        return [0.0] * len(X[0])
    return [sum(column) / len(kept) for column in zip(*kept)]


def classify(text, model):
    ids = encode(text, model["vocab"], model["max_len"])
    X = add_positions(embed(ids, model["table"]))
    mask = attention_mask(ids, len(ids), False)
    for params in model["layers"]:
        X = encoder_block(X, params, model["heads"], mask)
    logits = add_bias(matmul([mean_pool(X, ids)], model["Wc"]), model["bc"])[0]
    return softmax(logits)

def mean_pool(X, ids):
    # Averages over every position, padding included.
    return [sum(column) / len(X) for column in zip(*X)]


def classify(text, model):
    ids = encode(text, model["vocab"], model["max_len"])
    X = add_positions(embed(ids, model["table"]))
    mask = attention_mask(ids, len(ids), False)
    for params in model["layers"]:
        X = encoder_block(X, params, model["heads"], mask)
    logits = add_bias(matmul([mean_pool(X, ids)], model["Wc"]), model["bc"])[0]
    return softmax(logits)

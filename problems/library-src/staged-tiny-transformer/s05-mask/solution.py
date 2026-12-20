def padding_mask(ids):
    return [token != PAD_ID for token in ids]


def attention_mask(key_ids, n_queries, causal):
    keep = padding_mask(key_ids)
    return [[keep[j] and (not causal or j <= i) for j in range(len(key_ids))] for i in range(n_queries)]


def masked_softmax(row, keep):
    kept = [value for value, k in zip(row, keep) if k]
    if not kept:
        return [0.0] * len(row)
    probabilities = iter(softmax(kept))
    return [next(probabilities) if k else 0.0 for k in keep]


def masked_attention(Q, K, V, mask):
    weights = [masked_softmax(row, keep) for row, keep in zip(attention_scores(Q, K), mask)]
    return matmul(weights, V), weights

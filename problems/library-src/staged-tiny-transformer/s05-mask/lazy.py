def padding_mask(ids):
    return [token != PAD_ID for token in ids]


def attention_mask(key_ids, n_queries, causal):
    keep = padding_mask(key_ids)
    return [[keep[j] and (not causal or j <= i) for j in range(len(key_ids))] for i in range(n_queries)]


def masked_softmax(row, keep):
    # Softmax first, then zero the masked weights: the rest no longer sum to 1.
    return [p if k else 0.0 for p, k in zip(softmax(row), keep)]


def masked_attention(Q, K, V, mask):
    weights = [masked_softmax(row, keep) for row, keep in zip(attention_scores(Q, K), mask)]
    return matmul(weights, V), weights

def split_heads(M, heads):
    size = len(M[0]) // heads
    return [[row[h * size:(h + 1) * size] for row in M] for h in range(heads)]


def merge_heads(parts):
    return [[v for part in parts for v in part[i]] for i in range(len(parts[0]))]


def multi_head_attention(X, params, heads, mask):
    Q, K, V = matmul(X, params["Wq"]), matmul(X, params["Wk"]), matmul(X, params["Wv"])
    outputs = [
        masked_attention(q, k, v, mask)[0]
        for q, k, v in zip(split_heads(Q, heads), split_heads(K, heads), split_heads(V, heads))
    ]
    return matmul(merge_heads(outputs), params["Wo"])

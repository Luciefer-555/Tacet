def transpose(m):
    return [list(column) for column in zip(*m)]


def matmul(a, b):
    columns = transpose(b)
    return [[sum(x * y for x, y in zip(row, column)) for column in columns] for row in a]


def softmax(row):
    top = max(row)
    exps = [math.exp(v - top) for v in row]
    total = sum(exps)
    return [e / total for e in exps]


def attention_scores(Q, K):
    scale = math.sqrt(len(K[0]))
    return [[s / scale for s in row] for row in matmul(Q, transpose(K))]


def attention(Q, K, V):
    weights = [softmax(row) for row in attention_scores(Q, K)]
    return matmul(weights, V), weights

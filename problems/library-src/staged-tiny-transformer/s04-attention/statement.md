Write scaled dot-product attention, the core operation of a transformer.

Input: `{"Q": [[...]], "K": [[...]], "V": [[...]]}`. `Q` is `n_q x d_k`, `K` is
`n_k x d_k` and `V` is `n_k x d_v`.

    scores  = Q K^T / sqrt(d_k)
    weights = softmax of each row of scores
    output  = weights V

Write `transpose(m)`, `matmul(a, b)`, a numerically stable `softmax(row)`
(subtract the row maximum before `exp`, so scores in the thousands do not
overflow), `attention_scores(Q, K)` and `attention(Q, K, V)`, which returns
`(output, weights)`. Later stages reuse all of them.

Output: the line `weights`, the weight rows, the line `output`, the output
rows; values printed with `fmt`.

@@EXAMPLE@@

All dimensions are at most 48.

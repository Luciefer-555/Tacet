Add masks to attention, so a token cannot attend to padding or, in a decoder,
to tokens that come after it.

Input: `{"Q", "K", "V", "key_ids": [...], "causal": true|false}`. `key_ids`
holds the token id of each key; keys whose id is `PAD_ID` are padding.

Write:

- `padding_mask(ids)`: a list of booleans, `True` where the id is not `PAD_ID`;
- `attention_mask(key_ids, n_queries, causal)`: an `n_queries x n_keys` matrix
  where `mask[i][j]` is `True` when query `i` may attend to key `j`: key `j`
  is not padding and, if `causal`, `j <= i`;
- `masked_softmax(row, keep)`: the softmax over the kept entries only, with 0
  for every masked entry, so the kept weights still sum to 1. A row with
  nothing kept is all zeros;
- `masked_attention(Q, K, V, mask)`: like `attention`, using `attention_scores`
  and `masked_softmax`; returns `(output, weights)`.

Output: the line `mask`, the mask rows as `1`/`0` separated by spaces, then
`weights` and `output` as in stage 4.

@@EXAMPLE@@

All dimensions are at most 48.

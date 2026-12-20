Run several attention heads side by side.

Input: `{"X": [[...]], "params": {"Wq", "Wk", "Wv", "Wo"}, "heads": h, "key_ids": [...], "causal": bool}`.
`X` is `n x d`; every weight matrix is `d x d`; `h` divides `d`.

1. `Q = X Wq`, `K = X Wk`, `V = X Wv`.
2. `split_heads(M, h)` cuts the columns of an `n x d` matrix into `h`
   contiguous blocks of `d / h` columns: head 0 gets columns `0 .. d/h - 1`,
   head 1 the next `d/h`, and so on. It returns the list of `h` blocks.
3. Each head runs your `masked_attention` on its own blocks of `Q`, `K`, `V`,
   with the mask from `attention_mask(key_ids, n, causal)`.
4. `merge_heads(parts)` puts the head outputs back side by side, head 0 first.
5. The result is `merge_heads(...) Wo`.

Write `split_heads`, `merge_heads` and `multi_head_attention(X, params, heads, mask)`.

Output: the `n x d` result, one row per line, printed with `fmt`.

@@EXAMPLE@@

`n <= 32`, `d <= 16`.

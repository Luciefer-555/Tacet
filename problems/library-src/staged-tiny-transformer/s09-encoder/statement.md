Put the pieces together into one encoder block.

Input: `{"X": [[...]], "key_ids": [...], "heads": h, "params": {...}}`. `X` is
`n x d`, and `key_ids` holds the token id at each of the `n` positions.
`params` holds `Wq`, `Wk`, `Wv`, `Wo` (each `d x d`), `W1`, `b1`, `W2`, `b2`
(the feed-forward block), and `gamma1`, `beta1`, `gamma2`, `beta2` (the two
layer norms).

Write `encoder_block(X, params, heads, mask)`:

    A  = multi_head_attention(X, params, heads, mask)
    X1 = add_and_norm(X, A, gamma1, beta1)
    F  = feed_forward(X1, W1, b1, W2, b2)
    return add_and_norm(X1, F, gamma2, beta2)

The encoder sees the whole sentence, so the mask is
`attention_mask(key_ids, n, False)`: padding only, not causal.

Output: the block's `n x d` output, one row per line, printed with `fmt`.

@@EXAMPLE@@

`n <= 24`, `d <= 16`.

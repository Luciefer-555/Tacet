Wrap each sublayer in a residual connection followed by layer normalisation,
as the original (post-norm) transformer does: `LayerNorm(x + Sublayer(x))`.

Input: `{"X": [[...]], "sub": [[...]], "gamma": [...], "beta": [...]}`. `X`
and `sub` are both `n x d`; `gamma` and `beta` have `d` values.

Write `layer_norm(X, gamma, beta, eps=1e-5)`. For each row `x` on its own:

    mean = sum(x) / d
    var  = sum((v - mean) ** 2 for v in x) / d        (divide by d, not d - 1)
    out[j] = (x[j] - mean) / sqrt(var + eps) * gamma[j] + beta[j]

Then write `add_and_norm(X, sub, gamma, beta)`, which returns
`layer_norm(X + sub, gamma, beta)` with the default `eps`.

Output: `add_and_norm(X, sub, gamma, beta)`, one row per line, printed with `fmt`.

@@EXAMPLE@@

`n <= 32`, `d <= 16`.

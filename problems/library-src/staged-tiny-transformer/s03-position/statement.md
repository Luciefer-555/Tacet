Attention by itself cannot tell which token came first, so the model adds a
fixed sinusoidal positional encoding to the embeddings.

Input: the same object as stage 2, `{"vocab", "max_len", "text", "table"}`,
with an even `d`.

Write `positional_encoding(n, d)`, an `n x d` matrix where, for position `pos`
and pair index `i = 0, 1, ..., d/2 - 1`:

- `PE[pos][2i]     = sin(pos / 10000 ** (2i / d))`
- `PE[pos][2i + 1] = cos(pos / 10000 ** (2i / d))`

Sines and cosines are interleaved: even columns hold sines, odd columns hold
cosines. Then write `add_positions(x)`, which returns `x + PE` for an `n x d`
matrix `x`. Padding positions get their encoding too; masking deals with them
later.

Output: `add_positions(embed(encode(...), table))`, one row per line, printed
with `fmt`.

@@EXAMPLE@@

`d` is even, `2 <= d <= 16`, and `max_len <= 64`.

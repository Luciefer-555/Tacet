Look each token id up in an embedding table.

Input: `{"vocab": [...], "max_len": n, "text": "...", "table": [[...], ...]}`.
`table` has one row of `d` numbers per vocabulary entry.

Encode the text with your `encode` from stage 1, then write
`embed(ids, table)`, which returns one row per id:

- the id's table row multiplied by `sqrt(d)`, the scaling the original
  transformer applies so embeddings and positional encodings have a similar size;
- for `PAD_ID`, a row of `d` zeros whatever the table holds, so padding
  carries no signal (as `padding_idx` does in PyTorch).

Output: the embedded rows, one per line, values separated by single spaces
and printed with `fmt`.

@@EXAMPLE@@

`1 <= d <= 16`, at most 300 vocabulary entries.

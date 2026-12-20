Run a tiny transformer text classifier end to end, from raw text to class
probabilities, with every function you have written.

Input: `{"model": {...}, "labels": [...], "texts": [...]}`. The model holds
`vocab`, `max_len`, `table` (the embedding table), `heads`, `layers` (a list of
encoder-block parameter objects, as in stage 9), `Wc` (`d x c`) and `bc` (`c`
values) for the classifier over `c` labels.

For each text:

1. `ids = encode(text, vocab, max_len)`.
2. `X = add_positions(embed(ids, table))`.
3. `mask = attention_mask(ids, max_len, False)`; run each encoder block in
   `layers` in order, feeding each one's output to the next.
4. `mean_pool(X, ids)`: the average of the rows of `X` at non-padding
   positions only. If every position is padding, a row of `d` zeros.
5. `logits = pooled Wc + bc`; `probabilities = softmax(logits)`.

Write `mean_pool(X, ids)` and `classify(text, model)`, which returns the
probabilities.

Output: one line per text: the label with the highest probability (the first
one on a tie), then the probabilities, separated by single spaces and printed
with `fmt`.

@@EXAMPLE@@

`max_len <= 16`, `d <= 16`, at most 2 layers and 40 texts.

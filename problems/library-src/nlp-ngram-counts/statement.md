An n-gram is a run of `n` consecutive tokens. Language models count them, and
to learn which words start and end a sentence they pad the sequence with
boundary markers first.

Input: one JSON object on stdin:
`{"tokens": [...], "n": 2, "pad": false, "top": 5}`. `n >= 1`, `top >= 1`, and the
token list may be empty.

Rules:

- When `pad` is `true`, put `n - 1` copies of `<s>` before the tokens and `n - 1`
  copies of `</s>` after them before counting. (With `n = 1` padding adds
  nothing.)
- Count every n-gram, overlapping ones included.
- Order n-grams by count, highest first; break ties by comparing the n-grams as
  tuples of strings, smallest first (Python's default tuple ordering).
- Output the first `top` of them, one per line, as the count, a tab character,
  then the n-gram's tokens joined by single spaces.
- When there are no n-grams at all, print the single line `(none)`.

@@EXAMPLE@@

At most 4,000 tokens. Use only the standard library of your language.

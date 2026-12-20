Turn text into the token ids a model reads.

Input: one JSON object on stdin, `{"vocab": [...], "max_len": n, "texts": [...]}`.
A token's id is its index in `vocab`. Index 0 is always `"<pad>"` and index 1
is always `"<unk>"`.

To tokenize, lowercase the text. A token is then a maximal run of ASCII
letters and digits, and every other character that is not whitespace is a
token on its own (so `"don't!"` gives `don`, `'`, `t`, `!`).

To encode, map each token to its id (a token missing from the vocabulary gets
1, `<unk>`), keep the first `max_len` ids, and pad on the right with 0 up to
`max_len`.

Write `tokenize(text)` and `encode(text, vocab, max_len)`. `PAD_ID` and
`UNK_ID` are defined in the starter; later stages use them.

Output: for each text, two lines: the tokens as a JSON list (`json.dumps`),
then the encoded ids separated by single spaces.

@@EXAMPLE@@

Texts are ASCII, at most 400 characters. `1 <= max_len <= 64`.

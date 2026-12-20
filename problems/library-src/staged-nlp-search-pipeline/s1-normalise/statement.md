Raw text arrives with capitals, accents, punctuation and messy spacing.
Normalise it before anything else.

Input: one JSON object on stdin, `{"texts": [...]}`.

Write `normalise(text)`:

1. Lowercase the text.
2. Decompose it with `unicodedata.normalize("NFKD", ...)` and drop every
   combining mark (`unicodedata.combining(char)` is non-zero), so `café`
   becomes `cafe` and `naïve` becomes `naive`.
3. Treat the curly apostrophes `‘` and `’` as the plain apostrophe `'`.
4. Keep letters and digits (`str.isalnum`) and the apostrophe `'`; every other
   character, whitespace included, becomes a space.
5. Collapse runs of spaces to one and strip the ends.

Output: one line per text, the normalised text printed with `json.dumps`.

@@EXAMPLE@@

At most 200 texts of at most 300 characters each.

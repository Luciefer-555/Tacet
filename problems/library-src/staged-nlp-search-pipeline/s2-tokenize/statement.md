Split normalised text into tokens.

Input: `{"texts": [...]}`.

Write `tokenize(text)`:

1. Normalise the text with your `normalise` and split it on spaces.
2. Strip apostrophes from both ends of each piece (`'hello'` becomes `hello`).
3. Then, if the piece ends in `'s`, remove those two characters (`dog's`
   becomes `dog`).
4. Drop pieces that are now empty.

Apostrophes inside a word stay (`don't`, `o'clock`).

Output: one line per text, the tokens as a JSON list (`json.dumps`).

@@EXAMPLE@@

At most 200 texts of at most 300 characters each.

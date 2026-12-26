Every NLP pipeline starts by cutting text into tokens. Splitting on spaces is
not enough: `"Hello, world!"` should give `Hello`, `,`, `world`, `!`. But some
punctuation belongs inside a token: the apostrophe in `don't`, and the point or
comma in `3.14` and `1,000`.

Input: one JSON object on stdin, `{"text": "..."}`. The text may be empty.

Rules, scanning the text from left to right:

- Whitespace separates tokens and is never part of one.
- A **word** is a maximal run of letters and digits (`str.isalnum()`), which may
  also contain:
  - an apostrophe `'` that has a letter (`str.isalpha()`) immediately on both
    sides, as in `don't` or `o'clock`;
  - a `.` or `,` that has a digit (`str.isdigit()`) immediately on both sides, as
    in `3.14` or `1,000`.
- Every other character (punctuation, symbols, an underscore, an apostrophe or
  point that does not meet the rule above) is a token on its own. So `...` is
  three tokens.
- Case is kept as it is.

Output: the tokens as one JSON array, printed with `json.dumps(tokens)` (default
separators).

@@EXAMPLE@@

Texts have at most 25,000 characters. Use only the standard library of your language.

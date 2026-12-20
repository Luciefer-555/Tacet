Choose the vocabulary: the terms the index will track.

Input: `{"docs": [...], "stopwords": [...], "min_df": m, "max_size": k}`.

Write:

- `analyse(text, stopwords)`: the stems of `tokenize(text)`, leaving out every
  token that is in `stopwords` (compare tokens before stemming);
- `document_frequency(docs_terms)`: a dict mapping each term to the number of
  documents it appears in at least once, where `docs_terms` is one list of
  analysed terms per document;
- `build_vocabulary(docs_terms, min_df, max_size)`: the terms whose document
  frequency is at least `min_df`, ordered by document frequency (highest
  first), ties broken alphabetically, and cut to the first `max_size`.

A term's position in this list is its index in every vector from now on.

Output: the line `<n> terms`, where `n` is the vocabulary size, then one line
per vocabulary term: its index, the term, and its document
frequency, separated by single spaces.

@@EXAMPLE@@

At most 120 documents of at most 300 characters each; `1 <= min_df`, `1 <= max_size`.

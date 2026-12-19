TF-IDF weights a word by how often it occurs in a document (term frequency) and
down-weights words that occur in many documents (inverse document frequency).
Search engines and classic text classifiers use it to compare documents.

Input: one JSON object on stdin, `{"docs": [[...], ...]}`: at least one document,
each a list of tokens. A document may be empty.

Definitions, with `N` documents:

- `tf(t, d)` = occurrences of `t` in `d` divided by the number of tokens in `d`;
- `df(t)` = the number of documents that contain `t` at least once;
- `idf(t) = ln((1 + N) / (1 + df(t))) + 1` (natural log; the smoothing keeps a
  word that is in every document from getting weight zero);
- `w(t, d) = tf(t, d) * idf(t)`, and each document's vector is then divided by
  its Euclidean length so that it has length 1.

Output: one line per document, in input order. A line lists the document's
distinct terms in Python's default string order, each as `term:weight` with the
weight printed by the `fmt` helper in the starter code, separated by single
spaces. An empty document prints `(empty)`.

@@EXAMPLE@@

At most 250 documents of 40 tokens each. Use only the Python standard library.

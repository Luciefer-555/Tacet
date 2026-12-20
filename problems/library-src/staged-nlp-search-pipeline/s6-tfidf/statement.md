Weight the counts so rare terms matter more than common ones.

Input: the same object as stage 5.

Write:

- `idf_weights(docs_terms, vocabulary)`: one weight per vocabulary term,
  `ln((1 + n) / (1 + df)) + 1`, where `n` is the number of documents and `df`
  the term's document frequency (your `document_frequency`). This is the
  smoothed IDF: the `1 +` terms act as if one extra document held every term;
- `tfidf(counts, idf)`: multiply each count by its term's weight, then divide
  by the vector's Euclidean (L2) length so it has length 1. A vector of all
  zeros stays all zeros.

Queries use the documents' vocabulary and IDF weights.

Output: one line per document with its TF-IDF vector, values separated by
single spaces and printed with `fmt`, then the line `---`, then one line per query.

@@EXAMPLE@@

At most 120 documents and 20 queries of at most 300 characters each.

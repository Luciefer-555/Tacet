Put it all together: a tiny search engine.

Input: `{"docs": [...], "stopwords": [...], "min_df": m, "max_size": k, "top": t, "queries": [...]}`.

Write:

- `build_index(docs, stopwords, min_df, max_size)`: analyse the documents and
  return a dict with the `stopwords`, the `vocabulary`, the `idf` weights and
  each document's TF-IDF `vectors`;
- `search(query, index, top)`: analyse the query, build its TF-IDF vector with
  the index's vocabulary and IDF, score every document by cosine similarity,
  drop documents that score 0, and return up to `top` `(doc_index, score)`
  pairs, highest score first. Equal scores are ordered by document index,
  lowest first.

Output: one line per query, its results as `doc_index:score` separated by
single spaces (scores printed with `fmt`), or `(no results)`.

@@EXAMPLE@@

At most 120 documents and 20 queries of at most 300 characters each; `1 <= top <= 20`.

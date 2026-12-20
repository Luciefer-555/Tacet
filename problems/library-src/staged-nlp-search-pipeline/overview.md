Build a small search engine over a handful of documents, one pipeline step per
stage: normalise raw text, tokenize it, stem the tokens, build a vocabulary,
turn documents into bag-of-words counts, weight them with TF-IDF, compare them
with cosine similarity, and finally rank documents for a query. Each stage
starts from your accepted code for the stage before, and later stages call the
functions you already wrote.

Every rule is fully specified in the stage statements; follow them exactly
rather than a library's defaults. Use only the Python standard library.

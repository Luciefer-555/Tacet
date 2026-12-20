Turn each document into a vector of term counts over the vocabulary.

Input: `{"docs": [...], "stopwords": [...], "min_df": m, "max_size": k, "queries": [...]}`.

Build the vocabulary from the documents as in stage 4. Then write
`bag_of_words(terms, vocabulary)`: a list with one count per vocabulary term,
in vocabulary order, counting how many times each term occurs in `terms`.
Terms outside the vocabulary are ignored. Queries are analysed exactly like
documents and use the documents' vocabulary.

Output: the vocabulary as a JSON list, then one line per document with its
counts separated by single spaces, then the line `---`, then one line per query.

@@EXAMPLE@@

At most 120 documents and 20 queries of at most 300 characters each.

A bag-of-words model turns each document into a vector of word counts over a
fixed vocabulary. The vocabulary is learned from the training documents only,
and rare words are left out: a word must appear in at least `min_df` different
training documents.

Input: one JSON object on stdin:
`{"train": [[...], ...], "test": [[...], ...], "min_df": 2}`. Each document is a
list of tokens, already tokenized and lowercased. `min_df >= 1`, and at least
one word meets the cut-off.

Rules:

- A word's document frequency is the number of training documents that contain
  it at least once. Repeats inside one document count once.
- The vocabulary is every word with document frequency `>= min_df`, sorted in
  Python's default string order.
- Each test document's vector holds, for every vocabulary word in order, how
  many times it occurs in that document. Words outside the vocabulary are
  ignored.

Output: the vocabulary as one JSON array (`json.dumps(vocab)`), then one line
per test document with its counts separated by single spaces.

@@EXAMPLE@@

At most 300 documents of 40 tokens each. Use only the standard library of your language.

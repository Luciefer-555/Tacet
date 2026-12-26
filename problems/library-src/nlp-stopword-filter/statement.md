Stopword removal drops very common words such as `the` and `of` before
counting. A sentiment model has a catch: `not` and `no` are on most stopword
lists, and removing them turns `not good` into `good`. So this filter takes a
keep list that wins over the stopword list.

Input: one JSON object on stdin:
`{"tokens": [...], "stopwords": [...], "keep": [...]}`. Any list may be empty.

Rules:

- Compare words case-insensitively (`str.lower()`), in all three lists.
- Remove a token when it is a stopword and is not in the keep list.
- Keep every other token in its original order and original case.

Output: two lines. First the remaining tokens as one JSON array, printed with
`json.dumps(tokens)`; then the number of tokens removed.

@@EXAMPLE@@

At most 4,000 tokens and 500 stopwords. Use only the standard library of your language.

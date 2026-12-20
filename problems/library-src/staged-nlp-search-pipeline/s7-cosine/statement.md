Measure how alike two vectors are by the angle between them, not their length.

Input: the same object as stage 5.

Write `cosine(u, v)`: `dot(u, v) / (|u| |v|)`, where `|u|` is the Euclidean
length. If either vector is all zeros, the similarity is defined as 0 (a query
with no known terms matches nothing).

For each query, compare it with every document twice: once with plain
bag-of-words counts, once with TF-IDF vectors.

Output: for each query, one line with its count-vector cosine to every
document in order; then the line `---`; then for each query one line with its
TF-IDF cosine to every document. Values separated by single spaces, printed
with `fmt`.

@@EXAMPLE@@

At most 120 documents and 20 queries of at most 300 characters each.

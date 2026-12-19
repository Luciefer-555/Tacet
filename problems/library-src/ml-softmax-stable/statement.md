Softmax turns a row of logits into probabilities:
`softmax(z)_i = e^(z_i) / sum_j e^(z_j)`. Classifier heads apply it to every row
of a batch. Real logits can be large (`1000`) or very negative (`-1000`), and the
textbook formula overflows or divides by zero on both.

Input: one JSON object on stdin, `{"logits": [[...], ...]}`, one row per example.
Every row has at least one value. Logits lie between -5000 and 5000.

Output: the softmax of every row, one row per line, then a line containing
`---`, then the log-softmax of every row (`log softmax(z)_i`, natural log), one
row per line. Values are separated by single spaces and printed with the `fmt`
helper in the starter code. Log-softmax must stay accurate where the
probability itself rounds to zero.

Hint for the maths, not the code: softmax does not change when the same constant
is subtracted from every logit in a row.

@@EXAMPLE@@

At most 4,000 logits in total. Use only the Python standard library.

Before training, features are usually standardised: subtract the mean and
divide by the standard deviation. The statistics must come from the training
data alone. Computing them over the test rows as well quietly leaks the test
set into the model, and the evaluation stops meaning anything.

Real records also have gaps. Here a missing value is either `null` or an absent
key.

Input: one JSON object on stdin:
`{"columns": ["age", "income"], "train": [{...}, ...], "test": [{...}, ...]}`.
Each record is an object keyed by column name. Every training column has at
least one present value; the test set may be empty.

For each column, in the order of `columns`:

1. Compute the mean and the population standard deviation (divide by the count,
   not count - 1) over the **training** values that are present.
2. Normalise every test value as `(value - mean) / std`. A missing test value is
   first replaced by the training mean, so it normalises to `0`. A column whose
   standard deviation is `0` normalises every test value to `0`.

Output: a line `mean` followed by the column means, a line `std` followed by the
column standard deviations, then one line per test record with its normalised
values in column order. Separate values with single spaces and print every
number with the `fmt` helper in the starter code. The `Table` class in the
starter code reads a column out of a list of records.

@@EXAMPLE@@

At most 300 training and 300 test records. Use only the Python standard library.

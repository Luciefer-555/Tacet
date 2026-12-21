Three job boards export the same applicants in three different styles. Recruiters
call people twice, or not at all because the phone number is unreadable. Clean the
rows to the specification below, merge the rows that belong to the same person, and
report whether the list is complete enough to hand over.

Input: one JSON object on stdin, `{"goal": g, "rows": [[name, email, phone, applied, pay], ...]}`.
Every field is a string.

**1. Clean each field.** First trim spaces at both ends. A field is empty if what is
left, ignoring case, is one of: nothing at all, `-`, `na`, `n/a`, `null`, `none`.
Otherwise:

- `name`: split on spaces, write each word with a capital first letter and the rest
  in lower case, and join with single spaces.
- `email`: lower case. Valid if it has exactly one `@`, no spaces, something before
  the `@`, and a `.` after the `@` that is neither the first nor the last character of
  that part.
- `phone`: keep only the digits. Drop a leading `91` if there are 12 digits, or a
  leading `0` if there are 11. Valid if 10 digits are left and the first is 6 to 9.
- `applied`: one of `2026-03-07`, `07/03/2026` (day first) or `7 Mar 2026` (English
  three-letter month, any case). Days and months may have one or two digits. Write it
  as `2026-03-07`. A date that is not in the calendar is not valid.
- `pay`: a yearly amount, written in rupees (`650000`, `6,50,000`, optionally with
  `Rs.` or `Rs` in front) or in lakhs (`6.5 LPA`, at most two decimals; 1 lakh is
  100000 rupees). Ignore commas, spaces and case. Write it as whole rupees.

A value that is not valid becomes empty.

**2. Reject** every row that has neither an email nor a phone after cleaning.

**3. Merge.** Two remaining rows belong to the same person if they share an email or
a phone. This carries over: if row 1 matches row 2 and row 2 matches row 3, all three
are one person. For each field, use the value from the row with the latest `applied`
date that has a value in that field. Rows with no date count as the oldest, and for
equal dates the later row in the input wins.

**4. Report.** Print one line per person, in the order of each person's first row:
`name|email|phone|applied|pay`, with `-` for an empty field. Then print

```
rows <rows in the input>
rejected <rows rejected>
people <people printed>
complete <percentage of the printed fields that are not empty, rounded down>%
goal <met or missed>
```

The percentage is 0 when nobody is printed. The goal is met when it is at least `goal`.

@@EXAMPLE@@

At most 400 rows. Use only the Python standard library.

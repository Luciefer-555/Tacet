Map related word forms to one key, so a search for `jumping` also finds
`jumped`. This stemmer is a deliberately small, fully specified set of rules;
it is the same one as the single "small suffix-stripping stemmer" problem.

Input: `{"texts": [...]}`.

Write `stem(word)` for a token from `tokenize` (lowercase already):

1. A token of 3 characters or fewer is returned as it is.
2. **Plurals.** Apply the first rule that matches the ending:
   - `sses` becomes `ss` (`classes` to `class`);
   - `ies` becomes `y` (`ponies` to `pony`);
   - `ss`, `us` or `is`: no change (`glass`, `status`, `analysis`);
   - `s` is removed (`cats` to `cat`).
3. **Suffixes.** Look only at the first of `ing`, `ed`, `ly` that the word ends
   with. Remove it only if what is left has at least 3 characters and contains
   a vowel (`a`, `e`, `i`, `o`, `u`; `y` is not a vowel). Otherwise leave the
   word alone and stop this step (`sing` stays `sing`, `feed` stays `feed`).
4. **Double consonant.** Only if step 3 removed a suffix: when the word now ends
   in the same character twice, and that character is not a vowel and not `l`,
   `s` or `z`, drop one of them (`running` to `runn` to `run`; `falling` stays
   `fall`).

Output: one line per text, the stems of its tokens as a JSON list.

@@EXAMPLE@@

At most 200 texts of at most 300 characters each.

Stemming maps related word forms to one key, so a search for `jumping` also
finds `jumped`. This stemmer is a deliberately small, fully specified set of
rules. It is not the Porter stemmer: follow these rules exactly.

Input: one JSON object on stdin, `{"words": [...]}`. Each word is a non-empty
string of ASCII letters.

For each word:

1. Lowercase it. A word of 3 letters or fewer is returned as it is now.
2. **Plurals.** Apply the first rule that matches the ending:
   - `sses` becomes `ss` (`classes` to `class`);
   - `ies` becomes `y` (`ponies` to `pony`);
   - `ss`, `us` or `is`: no change (`glass`, `status`, `analysis`);
   - `s` is removed (`cats` to `cat`).
3. **Suffixes.** Look only at the first of `ing`, `ed`, `ly` that the word ends
   with. Remove it only if what is left has at least 3 letters and contains a
   vowel (`a`, `e`, `i`, `o`, `u`; `y` is not a vowel). Otherwise leave the word
   alone and stop this step (`sing` stays `sing`, `feed` stays `feed`).
4. **Double consonant.** Only if step 3 removed a suffix: when the word now ends
   in the same letter twice, and that letter is not a vowel and not `l`, `s` or
   `z`, drop one of them (`running` to `runn` to `run`; `falling` stays `fall`).

Output: the stems as one JSON array, printed with `json.dumps(stems)`.

@@EXAMPLE@@

At most 3,000 words. Use only the standard library of your language.

import * as fs from "fs";

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list: string[]): string =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

const VOWELS = "aeiou";

function stripPlural(word: string): string {
  if (word.endsWith("sses")) return word.slice(0, -2);
  if (word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.endsWith("ss") || word.endsWith("us") || word.endsWith("is")) return word;
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}

function stripSuffix(word: string): { word: string; removed: boolean } {
  for (const suffix of ["ing", "ed", "ly"]) {
    if (word.endsWith(suffix)) {
      const rest = word.slice(0, -suffix.length);
      if (rest.length >= 3 && [...rest].some((c) => VOWELS.includes(c))) return { word: rest, removed: true };
      return { word, removed: false };
    }
  }
  return { word, removed: false };
}

function stem(input: string): string {
  let word = input.toLowerCase();
  if (word.length <= 3) return word;
  const stripped = stripSuffix(stripPlural(word));
  word = stripped.word;
  const last = word[word.length - 1];
  if (stripped.removed && word.length >= 2 && last === word[word.length - 2] && !(VOWELS + "lsz").includes(last)) word = word.slice(0, -1);
  return word;
}

interface Input { words: string[] }
const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(dumps(data.words.map(stem)));

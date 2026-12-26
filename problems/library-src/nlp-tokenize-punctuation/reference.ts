import * as fs from "fs";

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list: string[]): string =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

const ALNUM = /[\p{L}\p{N}]/u;
const ALPHA = /\p{L}/u;
const DIGIT = /\p{Nd}/u;

function joinsWord(chars: string[], j: number): boolean {
  const char = chars[j];
  if (ALNUM.test(char)) return true;
  if (j + 1 >= chars.length) return false;
  const before = chars[j - 1];
  const after = chars[j + 1];
  if (char === "'") return ALPHA.test(before) && ALPHA.test(after);
  if (char === "." || char === ",") return DIGIT.test(before) && DIGIT.test(after);
  return false;
}

function tokenize(text: string): string[] {
  const chars = Array.from(text);
  const tokens: string[] = [];
  let i = 0;
  while (i < chars.length) {
    if (/\s/u.test(chars[i])) {
      i += 1;
    } else if (ALNUM.test(chars[i])) {
      let j = i + 1;
      while (j < chars.length && joinsWord(chars, j)) j += 1;
      tokens.push(chars.slice(i, j).join(""));
      i = j;
    } else {
      tokens.push(chars[i]);
      i += 1;
    }
  }
  return tokens;
}

interface Input { text: string }
const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(dumps(tokenize(data.text)));

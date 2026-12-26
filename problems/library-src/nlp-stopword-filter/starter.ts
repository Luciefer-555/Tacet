import * as fs from "fs";

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list: string[]): string =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function removeStopwords(tokens: string[], stopwords: string[], keep: string[]): { remaining: string[]; removed: number } {
  throw new Error("removeStopwords");
}

interface Input { tokens: string[]; stopwords: string[]; keep: string[] }
const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
const { remaining, removed } = removeStopwords(data.tokens, data.stopwords, data.keep);
console.log(dumps(remaining));
console.log(removed);

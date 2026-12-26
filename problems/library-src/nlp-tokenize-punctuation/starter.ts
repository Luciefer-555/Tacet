import * as fs from "fs";

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list: string[]): string =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function tokenize(text: string): string[] {
  throw new Error("tokenize");
}

interface Input { text: string }
const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(dumps(tokenize(data.text)));

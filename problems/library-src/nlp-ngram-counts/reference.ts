import * as fs from "fs";

interface Input { tokens: string[]; n: number; pad: boolean; top: number }
interface Row { gram: string[]; count: number }

const compareGrams = (a: string[], b: string[]): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length - b.length;
};

function topNgrams(tokens: string[], n: number, pad: boolean, top: number): Row[] {
  if (pad) tokens = [...Array<string>(n - 1).fill("<s>"), ...tokens, ...Array<string>(n - 1).fill("</s>")];
  const counts = new Map<string, Row>();
  for (let start = 0; start + n <= tokens.length; start++) {
    const gram = tokens.slice(start, start + n);
    const key = JSON.stringify(gram);
    const row = counts.get(key) ?? { gram, count: 0 };
    row.count++;
    counts.set(key, row);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || compareGrams(a.gram, b.gram)).slice(0, top);
}

const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
const rows = topNgrams(data.tokens, data.n, data.pad, data.top);
if (rows.length === 0) console.log("(none)");
for (const { gram, count } of rows) console.log(count + "\t" + gram.join(" "));

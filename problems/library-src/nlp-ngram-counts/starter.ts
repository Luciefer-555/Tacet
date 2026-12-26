import * as fs from "fs";

interface Input { tokens: string[]; n: number; pad: boolean; top: number }
interface Row { gram: string[]; count: number }

function topNgrams(tokens: string[], n: number, pad: boolean, top: number): Row[] {
  // Return the rows already ordered and cut to `top`.
  throw new Error("topNgrams");
}

const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
const rows = topNgrams(data.tokens, data.n, data.pad, data.top);
if (rows.length === 0) console.log("(none)");
for (const { gram, count } of rows) console.log(count + "\t" + gram.join(" "));

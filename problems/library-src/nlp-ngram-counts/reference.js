const fs = require("fs");

const compareGrams = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length - b.length;
};

function topNgrams(tokens, n, pad, top) {
  if (pad) tokens = [...Array(n - 1).fill("<s>"), ...tokens, ...Array(n - 1).fill("</s>")];
  const counts = new Map();
  for (let start = 0; start + n <= tokens.length; start++) {
    const gram = tokens.slice(start, start + n);
    const key = JSON.stringify(gram);
    if (!counts.has(key)) counts.set(key, { gram, count: 0 });
    counts.get(key).count++;
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || compareGrams(a.gram, b.gram)).slice(0, top);
}

const data = JSON.parse(fs.readFileSync(0, "utf8"));
const rows = topNgrams(data.tokens, data.n, data.pad, data.top);
if (rows.length === 0) console.log("(none)");
for (const { gram, count } of rows) console.log(count + "\t" + gram.join(" "));

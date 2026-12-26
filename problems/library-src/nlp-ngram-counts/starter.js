const fs = require("fs");

function topNgrams(tokens, n, pad, top) {
  // Return a list of { gram, count }, already ordered and cut to `top`.
  throw new Error("topNgrams");
}

const data = JSON.parse(fs.readFileSync(0, "utf8"));
const rows = topNgrams(data.tokens, data.n, data.pad, data.top);
if (rows.length === 0) console.log("(none)");
for (const { gram, count } of rows) console.log(count + "\t" + gram.join(" "));

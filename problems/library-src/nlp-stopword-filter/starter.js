const fs = require("fs");

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list) =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function removeStopwords(tokens, stopwords, keep) {
  // Return { remaining, removed }.
  throw new Error("removeStopwords");
}

const data = JSON.parse(fs.readFileSync(0, "utf8"));
const { remaining, removed } = removeStopwords(data.tokens, data.stopwords, data.keep);
console.log(dumps(remaining));
console.log(removed);

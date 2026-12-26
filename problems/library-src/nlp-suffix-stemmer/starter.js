const fs = require("fs");

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list) =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function stem(input) {
  throw new Error("stem");
}

const data = JSON.parse(fs.readFileSync(0, "utf8"));
console.log(dumps(data.words.map(stem)));

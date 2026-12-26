const fs = require("fs");

const dumps = (list) =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function buildVocabulary(train, minDf) {
  throw new Error("buildVocabulary");
}

function vectorize(doc, vocabulary) {
  throw new Error("vectorize");
}

const data = JSON.parse(fs.readFileSync(0, "utf8"));
const vocabulary = buildVocabulary(data.train, data.min_df);
console.log(dumps(vocabulary));
for (const doc of data.test) console.log(vectorize(doc, vocabulary).join(" "));

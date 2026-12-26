const fs = require("fs");

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list) =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function buildVocabulary(train, minDf) {
  const documentFrequency = new Map();
  for (const doc of train) {
    for (const word of new Set(doc)) documentFrequency.set(word, (documentFrequency.get(word) || 0) + 1);
  }
  return [...documentFrequency].filter(([, df]) => df >= minDf).map(([word]) => word).sort();
}

function vectorize(doc, vocabulary) {
  const counts = new Map();
  for (const word of doc) counts.set(word, (counts.get(word) || 0) + 1);
  return vocabulary.map((word) => counts.get(word) || 0);
}

const data = JSON.parse(fs.readFileSync(0, "utf8"));
const vocabulary = buildVocabulary(data.train, data.min_df);
console.log(dumps(vocabulary));
for (const doc of data.test) console.log(vectorize(doc, vocabulary).join(" "));

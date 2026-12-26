import * as fs from "fs";

interface Input { train: string[][]; test: string[][]; min_df: number }

// The same text Python's json.dumps gives for a list of strings.
const dumps = (list: string[]): string =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function buildVocabulary(train: string[][], minDf: number): string[] {
  const documentFrequency = new Map<string, number>();
  for (const doc of train) {
    for (const word of new Set(doc)) documentFrequency.set(word, (documentFrequency.get(word) ?? 0) + 1);
  }
  return [...documentFrequency].filter(([, df]) => df >= minDf).map(([word]) => word).sort();
}

function vectorize(doc: string[], vocabulary: string[]): number[] {
  const counts = new Map<string, number>();
  for (const word of doc) counts.set(word, (counts.get(word) ?? 0) + 1);
  return vocabulary.map((word) => counts.get(word) ?? 0);
}

const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
const vocabulary = buildVocabulary(data.train, data.min_df);
console.log(dumps(vocabulary));
for (const doc of data.test) console.log(vectorize(doc, vocabulary).join(" "));

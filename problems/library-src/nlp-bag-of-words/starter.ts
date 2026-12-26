import * as fs from "fs";

interface Input { train: string[][]; test: string[][]; min_df: number }

const dumps = (list: string[]): string =>
  "[" + list.map((s) => JSON.stringify(s).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))).join(", ") + "]";

function buildVocabulary(train: string[][], minDf: number): string[] {
  throw new Error("buildVocabulary");
}

function vectorize(doc: string[], vocabulary: string[]): number[] {
  throw new Error("vectorize");
}

const data: Input = JSON.parse(fs.readFileSync(0, "utf8"));
const vocabulary = buildVocabulary(data.train, data.min_df);
console.log(dumps(vocabulary));
for (const doc of data.test) console.log(vectorize(doc, vocabulary).join(" "));

#!/usr/bin/env node
/**
 * Human validation of the ranking (Phase A step 5).
 *
 * The calibration set measured the panel against an order I wrote. This
 * measures the whole system — correctness tier first, panel score within a
 * tier — against reviewers ranking real submissions by hand.
 *
 * THIS SCRIPT ONLY READS. It opens no write, and `--sheet` is the only command
 * that touches the database at all.
 *
 *   # 1. Make a blind sheet for one problem. Needs MONGODB_URI.
 *   node scripts/human-validation.mjs --sheet <problemId> --out review.json
 *
 *   # 2. A reviewer fills in "humanOrder" with the labels, best first.
 *
 *   # 3. Score it. Reads the sheet only; no database needed.
 *   node scripts/human-validation.mjs --score review.json
 *
 * The sheet carries the work under a label and nothing else: no name, no email,
 * no college, and neither the AI score nor the correctness tier. A reviewer
 * shown the system's answer is not an independent measurement. The shuffle is
 * seeded and the seed is written into the sheet, so a disagreement can be
 * reproduced rather than argued about.
 */

import { readFile, writeFile } from 'node:fs/promises';
import mongoose from 'mongoose';

import { blindReviewSheet, humanAgreement, systemOrderIds } from '../lib/humanValidation.ts';

function argumentAfter(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? null : process.argv[index + 1] ?? null;
}

function usage() {
  console.error('usage: human-validation.mjs --sheet <problemId> [--out <file>] [--seed <text>]');
  console.error('       human-validation.mjs --score <file>');
  process.exitCode = 1;
}

/** The fields a reviewer needs, and only those. */
const SHEET_FIELDS = {
  _id: 1,
  code: 1,
  content: 1,
  language: 1,
  correctnessScore: 1,
  correctnessTier: 1,
  aiScore: 1,
  submittedAt: 1,
};

async function readSubmissions(problemId) {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set. Required configuration has no fallback.');
    process.exitCode = 1;
    return null;
  }

  let objectId;
  try {
    objectId = new mongoose.Types.ObjectId(problemId);
  } catch {
    console.error(`${problemId} is not a problem id.`);
    process.exitCode = 1;
    return null;
  }

  await mongoose.connect(uri);
  try {
    return await mongoose.connection.db
      .collection('submissions')
      .find({ problemId: objectId, runOnly: { $ne: true } }, { projection: SHEET_FIELDS })
      .toArray();
  } finally {
    await mongoose.disconnect();
  }
}

async function makeSheet(problemId) {
  const rows = await readSubmissions(problemId);
  if (!rows) return;

  if (rows.length < 2) {
    console.error(`${rows.length} submission(s) for that problem. Validation needs at least two.`);
    process.exitCode = 1;
    return;
  }

  const sheet = blindReviewSheet(rows, {
    problem: problemId,
    seed: argumentAfter('--seed') ?? `human-validation-${problemId}`,
  });
  // The system's own order, kept out of the sheet the reviewer reads so it
  // cannot anchor them, and recomputed at scoring time from the sheet's ids.
  const out = argumentAfter('--out') ?? `human-validation-${problemId}.json`;
  await writeFile(out, `${JSON.stringify(sheet, null, 2)}\n`, 'utf8');

  console.log(`${sheet.submissions.length} submissions written to ${out} as ${sheet.submissions.map((entry) => entry.label).join(', ')}.`);
  console.log('Fill in "humanOrder" with the labels, best first, then score it.');
}

async function score(path) {
  const sheet = JSON.parse(await readFile(path, 'utf8'));

  if (!Array.isArray(sheet.humanOrder) || sheet.humanOrder.length === 0) {
    console.error('"humanOrder" is empty. Rank the labels first.');
    process.exitCode = 1;
    return;
  }

  // The sheet holds the submissions; the system order is recomputed from the
  // database so the comparison is against what the ranked list would show now.
  const rows = await readSubmissions(sheet.problem);
  if (!rows) return;

  const inSheet = new Set(sheet.submissions.map((entry) => entry.id));
  const rated = rows.filter((row) => inSheet.has(String(row._id)));
  if (rated.length !== sheet.submissions.length) {
    console.error(`the sheet has ${sheet.submissions.length} submissions but ${rated.length} are still in the database; re-make the sheet.`);
    process.exitCode = 1;
    return;
  }

  let agreement;
  try {
    agreement = humanAgreement(sheet.humanOrder, rated, { labels: sheet.submissions });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  const byId = new Map(sheet.submissions.map((entry) => [entry.id, entry.label]));
  const systemLabels = systemOrderIds(rated).map((id) => byId.get(id));

  console.log(`problem:        ${sheet.problem}`);
  console.log(`seed:           ${sheet.seed}`);
  console.log(`submissions:    ${agreement.submissions}`);
  console.log(`system order:   ${systemLabels.join(' > ')}`);
  console.log(`human order:    ${sheet.humanOrder.join(' > ')}`);
  console.log(`spearman:       ${agreement.spearman.toFixed(3)}`);
  console.log(`inverted pairs: ${agreement.invertedPairs} of ${agreement.totalPairs}`);
  console.log(`same top pick:  ${agreement.sameTopChoice ? 'yes' : 'no'}`);
}

const sheetFor = argumentAfter('--sheet');
const scoreFile = argumentAfter('--score');

if (sheetFor) await makeSheet(sheetFor);
else if (scoreFile) await score(scoreFile);
else usage();

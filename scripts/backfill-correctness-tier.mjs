#!/usr/bin/env node
/**
 * Fill in `correctnessTier` on submissions graded before the field existed.
 *
 * THIS SCRIPT WRITES TO THE DATABASE IT IS POINTED AT. Read it, check
 * MONGODB_URI, and run it only deliberately. It is not required for
 * correctness: the ranked list derives the tier for any row that lacks it
 * (lib/correctnessTier correctnessTierStage), so this only lets the stored
 * index do the work instead of the aggregation.
 *
 *   node scripts/backfill-correctness-tier.mjs --dry-run   # counts only
 *   node scripts/backfill-correctness-tier.mjs             # writes
 *
 * It sets no other field, touches no submission that already has a tier, and
 * never changes a score.
 */

import mongoose from 'mongoose';

import { CORRECTNESS_TIERS, tierOfPassRate } from '../lib/correctnessTier.ts';

const dryRun = process.argv.includes('--dry-run');

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not set. Required configuration has no fallback.');
    process.exitCode = 1;
    return;
  }

  await mongoose.connect(uri);
  const submissions = mongoose.connection.db.collection('submissions');
  const filter = { correctnessTier: { $exists: false } };
  const pending = await submissions.countDocuments(filter);
  console.log(`${pending} submission(s) without a correctness tier.`);

  if (dryRun || pending === 0) {
    await mongoose.disconnect();
    return;
  }

  // One update per tier rather than one per document: five writes, whatever the
  // size of the collection, and no cursor held open while writing.
  let written = 0;
  for (const tier of CORRECTNESS_TIERS) {
    const bound = { $gte: tier.minPassRate };
    const upper = CORRECTNESS_TIERS.find((other) => other.rank === tier.rank + 1);
    const range = upper ? { ...bound, $lt: upper.minPassRate } : bound;
    const result = await submissions.updateMany(
      { ...filter, correctnessScore: range },
      { $set: { correctnessTier: tier.rank } },
    );
    written += result.modifiedCount;
    console.log(`tier ${tier.rank} (${tier.label}): ${result.modifiedCount}`);
  }

  // Anything with no usable pass rate at all: the lowest tier, because a
  // missing grade is not a good grade.
  const ungraded = await submissions.updateMany(
    { ...filter, $or: [{ correctnessScore: null }, { correctnessScore: { $exists: false } }] },
    { $set: { correctnessTier: tierOfPassRate(null) } },
  );
  written += ungraded.modifiedCount;
  console.log(`ungraded: ${ungraded.modifiedCount}`);
  console.log(`${written} submission(s) updated.`);

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error('Backfill failed:', error.message);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});

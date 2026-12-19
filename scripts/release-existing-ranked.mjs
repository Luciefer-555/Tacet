/**
 * Pre-deploy step for D-53 (ranked results are a draft until released).
 *
 * Before that change, ranked results reached students as soon as ranking
 * finished. After it, every challenge without `resultsReleasedAt` is a draft,
 * so a challenge ranked yesterday would suddenly show its students nothing.
 * This script releases exactly the challenges that already have ranked
 * results and no release date, preserving what students could see before the
 * deploy. It releases nothing that was never ranked.
 *
 * Run it once BEFORE the deploy that ships D-53 (it works on the raw
 * collections, so the old code can still be running). Where the database is
 * reachable from your shell (development, or a tunnel):
 *
 *   npm run results:release-existing            # dry run: prints what it would do
 *   npm run results:release-existing -- --apply # writes
 *
 * On the production host the database is not published, so DEPLOY.md runs it
 * in a one-off container on the compose network instead. Needs MONGODB_URI
 * and nothing else but mongoose, which the production image has. Each release is recorded in the approval audit trail
 * (decidedVia "bootstrap", no person). Output names challenges by id and
 * title only, never a student. Running it again is a no-op.
 */
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const REASON = 'Ranked before D-53: results were already visible to students, so they are released at deploy.';

// `now` and `afterSelect` exist for the tests: a fixed stamp, and a hook that runs between
// choosing candidates and writing, where a real owner's click could land.
export async function runReleaseExisting({ argv = process.argv, env = process.env, log = console.log, now = new Date(), afterSelect } = {}) {
  const uri = env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required.');
  const apply = argv.includes('--apply');

  const connection = await mongoose.createConnection(uri).asPromise();
  try {
    const problems = connection.collection('problems');
    const submissions = connection.collection('submissions');
    const audits = connection.collection('approvalaudits');

    // Challenges with at least one ranked result: one grouped query, no per-challenge lookups.
    const ranked = await submissions
      .aggregate([{ $match: { status: 'scored' } }, { $group: { _id: '$problemId', scored: { $sum: 1 } } }])
      .toArray();
    const scoredBy = new Map(ranked.map((row) => [String(row._id), row.scored]));

    // `resultsReleasedAt: null` matches both a missing field and an explicit null.
    const candidates = scoredBy.size === 0
      ? []
      : await problems
        .find({ _id: { $in: ranked.map((row) => row._id) }, resultsReleasedAt: null }, { projection: { title: 1 } })
        .toArray();

    log(apply ? 'Applying releases.' : 'Dry run: nothing will be written. Pass --apply to release.');
    if (candidates.length === 0) {
      log('Nothing to release.');
      return { applied: apply, candidates: 0, released: 0 };
    }
    for (const problem of candidates) {
      const title = String(problem.title ?? '').slice(0, 80);
      log(`  ${apply ? 'releasing' : 'would release'} ${problem._id} "${title}" (${scoredBy.get(String(problem._id))} ranked)`);
    }
    if (!apply) {
      log(`Would release: ${candidates.length}.`);
      return { applied: false, candidates: candidates.length, released: 0 };
    }

    if (afterSelect) await afterSelect();

    // One stamp for the whole run. The filter keeps the write from touching a
    // challenge someone released a moment ago. A release by an owner always
    // records who clicked it, and ours records nobody, so "stamped with this
    // run's time and released by nobody" finds exactly this run's releases even
    // if an owner's click shares the same millisecond.
    const stamp = now;
    const ids = candidates.map((problem) => problem._id);
    const ours = { _id: { $in: ids }, resultsReleasedAt: stamp, resultsReleasedBy: null };
    await problems.updateMany(
      { _id: { $in: ids }, resultsReleasedAt: null },
      { $set: { resultsReleasedAt: stamp, resultsReleasedBy: null } },
    );
    const released = await problems.find(ours, { projection: { _id: 1 } }).toArray();

    try {
      if (released.length > 0) {
        await audits.insertMany(released.map((problem) => ({
          subjectId: problem._id,
          subjectKind: 'challenge',
          decision: 'release_results',
          fromStatus: 'draft',
          toStatus: 'released',
          reason: REASON,
          decidedVia: 'bootstrap',
          decidedBy: null,
          decidedAt: stamp,
        })));
      }
    } catch (error) {
      // No release without its record: undo this run's releases and fail.
      await problems.updateMany(ours, { $set: { resultsReleasedAt: null, resultsReleasedBy: null } });
      throw error;
    }
    log(`Released: ${released.length}.`);
    return { applied: true, candidates: candidates.length, released: released.length };
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // dotenv is a dev dependency: absent in the production image, where the
  // container's own environment already holds MONGODB_URI.
  try {
    const { default: dotenv } = await import('dotenv');
    dotenv.config({ path: '.env.local' });
  } catch {
    // Not installed; use the environment as it is.
  }
  runReleaseExisting().catch((error) => {
    console.error(error instanceof Error ? error.message : 'release-existing-ranked failed.');
    process.exitCode = 1;
  });
}

/**
 * Runs the four scripted discussions through the Judge three times and reports
 * ordering against the written-down expected order, plus the spread per case.
 *
 * Same shape as `ranking-service/tools/run_calibration.py`, and for the same
 * reason: a score a company might read is only worth showing if it agrees with
 * an order a person would defend, and only worth trusting if it says roughly
 * the same thing twice.
 *
 * Reads nothing from a database. Needs a configured NIM endpoint and key; with
 * none it says so and exits, rather than printing a number it did not measure.
 *
 *   node --import ./scripts/register-loader.mjs --experimental-strip-types \
 *     scripts/pacman-calibration.mjs [runs]
 */

import { writeFileSync } from 'node:fs';

import { askNim } from '../lib/nimClient.ts';
import { buildJudgeMessages } from '../lib/pacman/judgePrompt.ts';
import { parseJudgePayload } from '../lib/pacman/judge.ts';
import { JUDGE_MAX_TOKENS, JUDGE_TIMEOUT_MS } from '../lib/pacman/config.ts';
import {
  CALIBRATION_TRANSCRIPTS,
  EXPECTED_ORDER,
  expectedRanks,
  overallOf,
  spearman,
  varianceReport,
} from './pacman-calibration-set.mjs';

const RUNS = Number(process.argv[2] ?? 3);

/** The Judge's own view of one transcript: the four ghosts' axes, averaged. */
function overallAcrossGhosts(perGhost) {
  const perGhostOverall = Object.values(perGhost)
    .map((axes) => overallOf(axes))
    .filter((value) => typeof value === 'number');
  if (perGhostOverall.length === 0) return null;
  return perGhostOverall.reduce((total, value) => total + value, 0) / perGhostOverall.length;
}

async function judgeOnce(entry) {
  const messages = buildJudgeMessages(entry.turns).map((message) => ({
    role: message.role,
    content: message.content,
  }));
  // The Judge reasons for well over a thousand tokens before its JSON.
  const raw = await askNim(messages, { maxTokens: JUDGE_MAX_TOKENS, timeoutMs: JUDGE_TIMEOUT_MS });
  const parsed = parseJudgePayload(raw);
  // A payload the Judge did not produce cleanly is not quietly rounded into a
  // score: it is reported as unscored, which is itself a calibration finding.
  if (!parsed) return { overall: null, perGhost: null, unparsed: true };
  return { overall: overallAcrossGhosts(parsed.perGhost), perGhost: parsed.perGhost, unparsed: false };
}

async function main() {
  if (!process.env.NVIDIA_API_KEY) {
    process.stdout.write('No NIM key configured. Nothing was measured; no report written.\n');
    return 2;
  }

  const expected = expectedRanks(EXPECTED_ORDER);
  const runs = [];

  for (let run = 0; run < RUNS; run += 1) {
    const results = [];
    for (const entry of CALIBRATION_TRANSCRIPTS) {
      let outcome;
      try {
        outcome = await judgeOnce(entry);
      } catch (error) {
        outcome = { overall: null, perGhost: null, unparsed: false, failed: error?.name ?? 'error' };
      }
      results.push({ id: entry.id, ...outcome });
    }
    const correlation = spearman(results, expected);
    runs.push({
      run: run + 1,
      order: [...results]
        .filter((result) => typeof result.overall === 'number')
        .sort((a, b) => b.overall - a.overall)
        .map((result) => result.id),
      spearman: correlation === null ? null : Number(correlation.toFixed(3)),
      scores: Object.fromEntries(results.map((result) => [
        result.id,
        result.overall === null ? null : Number(result.overall.toFixed(2)),
      ])),
      unparsed: results.filter((result) => result.unparsed).map((result) => result.id),
      failed: results.filter((result) => result.failed).map((result) => `${result.id}:${result.failed}`),
    });
  }

  const report = {
    expectedOrder: EXPECTED_ORDER,
    runs,
    variance: varianceReport(runs.map((run) => run.scores)),
    notes: CALIBRATION_TRANSCRIPTS.map((entry) => ({ id: entry.id, is: entry.note })),
  };

  const path = process.env.PACMAN_CALIBRATION_OUT ?? 'pacman-calibration.json';
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}

main().then((code) => process.exit(code), (error) => {
  process.stdout.write(`calibration failed: ${error?.name ?? 'error'}\n`);
  process.exit(1);
});

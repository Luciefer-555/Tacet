import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPilotMetrics,
  emptyPilotMetrics,
  repeatCompanyUse,
  queueWaitSummary,
  tierDistribution,
  leafNumbers,
} from '../lib/pilotMetrics.ts';

// Every input below is already aggregated: the route does the counting in the
// database and this module only shapes it. That is deliberate — a pure
// shaper is the part worth testing, and it cannot accidentally carry a
// student's row into the response because it never sees one.

test('an empty pilot returns zeros, not nulls or absent keys', () => {
  const metrics = buildPilotMetrics({
    challengesStarted: 0,
    challengesSubmitted: 0,
    tierCounts: [],
    jobs: [],
    failedJobs: 0,
    failedSubmissions: 0,
    queuedSubmissions: 0,
    problemsPerCompany: [],
  });

  assert.deepEqual(metrics, emptyPilotMetrics());

  // The tier ranks are labels for the buckets, not measurements, so they are
  // the one set of non-zero numbers an empty pilot may return.
  const measured = { ...metrics, tierDistribution: metrics.tierDistribution.map((row) => row.count) };
  for (const value of leafNumbers(measured)) {
    assert.equal(value, 0, 'every measured leaf of an empty pilot must be the number 0');
  }
  assert.equal(metrics.tierDistribution.length, 5, 'the buckets exist even when they are empty');
});

test('started and submitted are reported separately, with the drop-off between them', () => {
  const metrics = buildPilotMetrics({
    challengesStarted: 40,
    challengesSubmitted: 10,
    tierCounts: [],
    jobs: [],
    failedJobs: 0,
    failedSubmissions: 0,
    queuedSubmissions: 0,
    problemsPerCompany: [],
  });

  assert.equal(metrics.challengesStarted, 40);
  assert.equal(metrics.challengesSubmitted, 10);
  // 10 of 40, as a whole percentage. The number a pilot review actually asks for.
  assert.equal(metrics.submissionRatePercent, 25);
});

test('the submission rate is 0 when nothing was ever started, never a division by zero', () => {
  const metrics = buildPilotMetrics({
    challengesStarted: 0,
    challengesSubmitted: 7,
    tierCounts: [],
    jobs: [],
    failedJobs: 0,
    failedSubmissions: 0,
    queuedSubmissions: 0,
    problemsPerCompany: [],
  });

  assert.equal(metrics.submissionRatePercent, 0);
  assert.ok(Number.isFinite(metrics.submissionRatePercent));
});

test('the tier distribution names every tier, including the ones nobody reached', () => {
  const distribution = tierDistribution([
    { tier: 4, count: 3 },
    { tier: 2, count: 1 },
  ]);

  assert.equal(distribution.length, 5, 'all five tiers are always present');
  const byTier = Object.fromEntries(distribution.map((row) => [row.tier, row]));
  assert.equal(byTier[4].count, 3);
  assert.equal(byTier[2].count, 1);
  assert.equal(byTier[3].count, 0);
  assert.equal(byTier[0].count, 0);
  assert.equal(byTier[4].label, 'Passes all tests');
  // A label is not identifying data, and without it the numbers mean nothing.
  for (const row of distribution) assert.equal(typeof row.label, 'string');
});

test('an unranked submission with no tier is counted as untiered, not silently dropped', () => {
  const distribution = tierDistribution([
    { tier: 4, count: 2 },
    { tier: null, count: 5 },
  ]);

  const total = distribution.reduce((sum, row) => sum + row.count, 0);
  assert.equal(total, 2, 'rows without a tier do not inflate a tier bucket');

  const metrics = buildPilotMetrics({
    challengesStarted: 0,
    challengesSubmitted: 7,
    tierCounts: [
      { tier: 4, count: 2 },
      { tier: null, count: 5 },
    ],
    jobs: [],
    failedJobs: 0,
    failedSubmissions: 0,
    queuedSubmissions: 0,
    problemsPerCompany: [],
  });
  assert.equal(metrics.untieredSubmissions, 5);
});

test('queue wait reports the middle and the tail, in whole seconds', () => {
  // Five finished jobs: 1s, 2s, 3s, 10s, 100s.
  const base = Date.UTC(2026, 11, 1, 12, 0, 0);
  const jobs = [1, 2, 3, 10, 100].map((seconds) => ({
    createdAt: new Date(base),
    finishedAt: new Date(base + seconds * 1000),
  }));

  const summary = queueWaitSummary(jobs);
  assert.equal(summary.finishedJobs, 5);
  assert.equal(summary.medianSeconds, 3);
  assert.equal(summary.slowestSeconds, 100);
  // The 90th percentile of five values is the fifth, by nearest-rank.
  assert.equal(summary.p90Seconds, 100);
});

test('a job that never finished is not counted as a fast one', () => {
  const base = Date.UTC(2026, 11, 1, 12, 0, 0);
  const summary = queueWaitSummary([
    { createdAt: new Date(base), finishedAt: new Date(base + 4000) },
    { createdAt: new Date(base), finishedAt: null },
  ]);

  assert.equal(summary.finishedJobs, 1, 'an unfinished job has no duration to average');
  assert.equal(summary.unfinishedJobs, 1);
  assert.equal(summary.medianSeconds, 4);
});

test('a company with one challenge is not repeat use', () => {
  assert.equal(repeatCompanyUse([{ companyId: 'acme', problems: 1 }]).repeatCompanies, 0);
});

test('repeat use counts companies, not challenges, and ignores problems with no company', () => {
  const summary = repeatCompanyUse([
    { companyId: 'acme', problems: 4 },
    { companyId: 'globex', problems: 2 },
    { companyId: 'initech', problems: 1 },
    { companyId: null, problems: 9 },
    { companyId: '', problems: 3 },
  ]);

  assert.equal(summary.companiesWithChallenges, 3);
  assert.equal(summary.repeatCompanies, 2);
  assert.equal(summary.mostChallengesByOneCompany, 4);
});

test('nothing in the payload is a string that could carry identity', () => {
  const metrics = buildPilotMetrics({
    challengesStarted: 12,
    challengesSubmitted: 9,
    tierCounts: [{ tier: 4, count: 9 }],
    jobs: [{ createdAt: new Date(0), finishedAt: new Date(5000) }],
    failedJobs: 1,
    failedSubmissions: 2,
    queuedSubmissions: 3,
    problemsPerCompany: [
      { companyId: 'a-real-company-id', problems: 2 },
      { companyId: 'another', problems: 1 },
    ],
  });

  const serialized = JSON.stringify(metrics);
  // The company id went in. It must not come out: the count is the answer.
  assert.ok(!serialized.includes('a-real-company-id'), 'a company id reached the payload');
  assert.ok(!serialized.includes('another'));

  // Only the tier labels are strings. Everything else is a number.
  const strings = [...serialized.matchAll(/:"([^"]*)"/g)].map((match) => match[1]);
  for (const value of strings) {
    assert.match(value, /^Passes /, `unexpected string in the payload: ${value}`);
  }
});

test('the failure counts distinguish a failed job from a failed submission', () => {
  const metrics = buildPilotMetrics({
    challengesStarted: 0,
    challengesSubmitted: 0,
    tierCounts: [],
    jobs: [],
    failedJobs: 4,
    failedSubmissions: 7,
    queuedSubmissions: 2,
    problemsPerCompany: [],
  });

  assert.equal(metrics.ranking.failedJobs, 4);
  assert.equal(metrics.ranking.failedSubmissions, 7);
  assert.equal(metrics.ranking.queuedSubmissions, 2);
});

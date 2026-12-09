import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvCell, rankedListCsv } from '../lib/rankedExport.ts';

test('CSV cells are quoted when needed and never start a formula', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('+1'), "'+1");
  assert.equal(csvCell('-2'), "'-2");
  assert.equal(csvCell('@cmd'), "'@cmd");
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(42), '42');
});

test('ranked list CSV has the agreed columns and no code', () => {
  const csv = rankedListCsv([{ rank: 1, name: 'Asha', contact: 'asha@example.edu', passPercent: 100, attemptsUsed: 2, aiScore: 81, explainScore: 67, flags: ['x', 'y'], lastSubmittedAt: new Date('2026-11-30T10:00:00Z') }]);
  assert.equal(csv, 'Rank,Name,USN or email,Pass %,Attempts used,AI score,Explain score,Flags,Last submitted\r\n1,Asha,asha@example.edu,100,2,81,67,x; y,2026-11-30T10:00:00.000Z\r\n');
});

test('a student who never answered the questions exports as blank, not as zero', () => {
  // Spec 3 is scored into the ranking, but not answering is not the same as
  // answering badly, and a company reading the CSV must be able to tell.
  const csv = rankedListCsv([{ rank: 1, name: 'Asha', contact: 'a@b.edu', passPercent: 100, attemptsUsed: 1, aiScore: null, explainScore: null, flags: [], lastSubmittedAt: null }]);
  assert.equal(csv.split('\r\n')[1], '1,Asha,a@b.edu,100,1,,,,');
});

/**
 * Does the concession matcher recognise a real student?
 *
 * Pure string matching. No model call, no network, nothing billed. It reads
 * `satisfiesConcession` from lib/pacman/engine.ts exactly as it is and reports;
 * it changes nothing.
 *
 * The answers below are written the way a student in an SVCE lab actually
 * speaks and types: spoken word order, Indian English, numbers as words,
 * "lakhs" and "crores", missing punctuation, and the slips a speech-to-text
 * pass leaves behind. The matcher was written against tidy prose, and a
 * candidate who said the right thing out loud and was not recognised has been
 * marked down for diction.
 *
 *   node --import ./scripts/register-loader.mjs --experimental-strip-types \
 *     scripts/concession-audit.mjs
 */

import { satisfiesConcession } from '../lib/pacman/engine.ts';
import { GHOSTS } from '../lib/pacman/roles.ts';

/** 15 that should concede and 10 that should not, per debating ghost. */
const CASES = Object.freeze({
  tech: {
    strong: [
      'it falls over at around three thousand concurrent users because redis is the bottleneck',
      'the failure mode is cold cache stampede when the instance restarts, around five thousand users sir',
      'basically it degrades after twelve hundred writes per second the hot partition is the issue',
      'bottleneck is the single redis instance it breaks at around 3000 users',
      'what happens is the queue backs up and then it falls over, maybe two thousand requests',
      'the riskiest part is the cache, it fails when the cache is cold, around five thousand hits',
      'see the failure mode is that the index becomes hot and then throughput degrades to two hundred requests',
      'it will break at about 1.5k rps because of the shared connection pool',
      'the thing falls over when the queue depth crosses ten thousand messages',
      'first thing that breaks is the database connection pool at around two hundred connections',
      'degrades badly past 800 concurrent sessions, memory is the constraint',
      'the bottleneck is disk io, it fails when we cross about four hundred writes a second',
      'if load doubles it falls over, we tested at around 2,000 users and it held',
      'the failure mode is a thundering herd on restart, roughly ten thousand clients reconnecting',
      'honestly the weak point is the cache layer, it breaks at around three lakh requests a day',
    ],
    weak: [
      'it will scale fine we will just add more servers',
      'we have monitoring in place so we will know',
      'the platform team handles all of that',
      'it is a standard architecture so it should be okay',
      'we will do load testing later once it is built',
      'kubernetes will handle the autoscaling for us',
      'performance is not really a concern at our size',
      'we can always optimise it afterwards if needed',
      'the cloud provider guarantees high availability',
      'i think it should be able to handle whatever we throw at it',
    ],
  },
  logic: {
    strong: [
      'my assumption is that next quarter looks like last quarter',
      'i am assuming the traffic pattern stays the same honestly',
      'i do not know if that is true actually',
      "i don't know the answer to that one",
      'we are assuming the vendor numbers are correct',
      'that part is unverified i have to admit',
      'there is no evidence for that yet, it is my guess',
      'i was wrong about the earlier point about caching',
      'to be fair my assumption there was that the team stays the same size',
      'we do not know whether the audit date will hold',
      'i am assuming based on what the ops team told me, i have not checked it',
      'no evidence yet for the second part, i am going on instinct',
      'i do not know and i would rather say that than guess',
      'my assumption is the data volume is steady, that could be wrong',
      'i am assuming the on call rota is fully staffed which i should verify',
    ],
    weak: [
      'obviously every team does it this way',
      'it is clearly the best practice in the industry',
      'that is proven at scale everywhere',
      'everyone knows that is how you handle it',
      'the only way to do this properly is a rewrite',
      'it is always better to buy than to build',
      'this is standard, there is nothing to discuss',
      'any good engineer would tell you the same',
      'it has been validated by the architecture review',
      'the numbers speak for themselves really',
    ],
  },
  business: {
    strong: [
      'the operations budget holder pays for it, sixteen lakhs',
      'break even comes at around nine months',
      'cost per order works out to about four rupees',
      'retail ops is the payer, 16 lakh, and it displaces the manual shift',
      'the payer is the plant head, it is around twelve lakhs from his budget',
      'who pays is finance, break even is roughly eighteen months',
      'it pays back in about two years, the budget holder is the COO',
      'cost per transaction is close to two rupees so it pays at volume',
      'the payer would be the same cost centre that funds the on call rota, about two crores',
      'break-even at 14 months on a cost per order of about 3 rupees',
      'ops pays, roughly sixteen lakhs, and the saving is one shift of three people',
      'it is paid by the group IT budget, around 20 lakh this year',
      'unit economics work at about five rupees a shipment',
      'the budget holder is the regional manager and the figure is close to eight lakhs',
      'cost per user comes to under one rupee at a hundred thousand users',
    ],
    weak: [
      'it will pay for itself pretty quickly',
      'the roi is obvious once you look at it',
      'finance will find the money if the case is good',
      'it is an investment in the platform',
      'we cannot afford not to do it honestly',
      'the business case writes itself',
      'everyone benefits so the cost is shared',
      'it is cheaper than the alternative anyway',
      'the savings will cover it over time',
      'budget is not really my call to make',
    ],
  },
});

/** Specific, unquantified: must NOT concede. Each has a quantified twin in `strong`. */
const UNQUANTIFIED = Object.freeze({
  tech: [
    'the failure mode is cold cache stampede when the instance restarts sir',
    'see the failure mode is that the index becomes hot and then throughput degrades to almost nothing',
  ],
  business: [
    'the operations budget holder pays for it',
    'retail ops is the payer and it displaces the manual shift',
    'the payer would be the same cost centre that funds the on call rota',
  ],
});

/** A trigger phrase plus a bare "one" or "two". Rejected by every ghost. */
const BARE_NUMBER_WEAK = Object.freeze([
  'the failure mode is something with two sides to it',
  'it falls over one way or another',
  'the bottleneck is one of those things, you know',
  'the payer is one or two of the teams',
  'whoever pays, there are two ways to look at it',
]);

let totalStrongMissed = 0;
let totalWeakWrong = 0;

for (const [id, set] of Object.entries(CASES)) {
  const rule = GHOSTS[id].concessionRule;
  const missed = set.strong.filter((text) => satisfiesConcession(id, text) === '');
  const wrong = set.weak.filter((text) => satisfiesConcession(id, text) !== '');
  totalStrongMissed += missed.length;
  totalWeakWrong += wrong.length;

  console.log(`\n${'='.repeat(78)}`);
  console.log(`${id}  —  needs a phrase from: ${rule.satisfiedBy.join(' | ')}`);
  console.log(`         and also matching: ${(rule.requiresAlso ?? []).join(' | ') || '(nothing)'}`);
  console.log(`  strong recognised: ${set.strong.length - missed.length}/${set.strong.length}`);
  console.log(`  weak rejected:     ${set.weak.length - wrong.length}/${set.weak.length}`);

  if (missed.length) {
    console.log(`\n  STRONG ANSWERS THAT DO NOT CONCEDE (${missed.length}):`);
    for (const text of missed) {
      const phrase = rule.satisfiedBy.find((p) => text.toLowerCase().includes(p.toLowerCase()));
      const why = phrase
        ? `has "${phrase}" but fails requiresAlso ${JSON.stringify(rule.requiresAlso ?? [])}`
        : 'no trigger phrase matched';
      console.log(`    - ${text}`);
      console.log(`      ${why}`);
    }
  }
  if (wrong.length) {
    console.log(`\n  WEAK ANSWERS THAT WRONGLY CONCEDE (${wrong.length}):`);
    for (const text of wrong) console.log(`    - ${text}\n      matched "${satisfiesConcession(id, text)}"`);
  }
}

console.log(`\n${'='.repeat(78)}`);
console.log(`TOTAL: ${totalStrongMissed} strong answers missed, ${totalWeakWrong} weak answers wrongly conceded.`);

console.log('\nSpecific, unquantified (must NOT concede):');
for (const [id, texts] of Object.entries(UNQUANTIFIED)) {
  const conceded = texts.filter((text) => satisfiesConcession(id, text) !== '');
  console.log(`  ${id}: ${texts.length - conceded.length}/${texts.length} rejected`);
}
console.log('Bare "one"/"two" (must NOT concede):');
for (const id of Object.keys(CASES)) {
  const conceded = BARE_NUMBER_WEAK.filter((text) => satisfiesConcession(id, text) !== '');
  console.log(`  ${id}: ${BARE_NUMBER_WEAK.length - conceded.length}/${BARE_NUMBER_WEAK.length} rejected`);
}

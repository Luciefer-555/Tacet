// Layer 4 of the problem library: business scenarios with real numbers and a
// measurable goal, with the algorithm left for the student to recognise. Each
// one also carries a per-student variant spec, off by default.
// See docs/STAGED_PROBLEMS.md, "Problem library".
import { defineLibrarySuite } from './problem-library/suite.mjs';
import { defineVariantSuite } from './problem-library/variantSuite.mjs';

const LAYER_4 = [
  { slug: 'biz-llm-bill', layer: 4, track: 'business' },
  { slug: 'biz-latency-slo', layer: 4, track: 'business' },
  { slug: 'biz-retry-policy', layer: 4, track: 'business' },
  { slug: 'biz-clean-applicants', layer: 4, track: 'business' },
  { slug: 'biz-cost-per-ticket', layer: 4, track: 'business' },
];

defineLibrarySuite(LAYER_4);
defineVariantSuite(LAYER_4.map((problem) => problem.slug));

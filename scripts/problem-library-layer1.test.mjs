// Layer 1 of the problem library: tiny, self-contained ML, NLP and data-science
// building blocks. No stages. See docs/STAGED_PROBLEMS.md, "Problem library".
import { defineLibrarySuite } from './problem-library/suite.mjs';

defineLibrarySuite([
  { slug: 'ml-relu', layer: 1, track: 'ml-activations' },
  { slug: 'ml-leaky-relu', layer: 1, track: 'ml-activations' },
  { slug: 'ml-sigmoid-stable', layer: 1, track: 'ml-activations' },
  { slug: 'ml-softmax-stable', layer: 1, track: 'ml-activations' },
  { slug: 'ml-dropout-seeded-mask', layer: 1, track: 'ml-regularisation' },
  { slug: 'ml-l1-l2-penalty', layer: 1, track: 'ml-regularisation' },
  { slug: 'ml-mse-gradient', layer: 1, track: 'ml-optimisation' },
  { slug: 'ml-logistic-gd-step', layer: 1, track: 'ml-optimisation' },
  { slug: 'ds-train-test-normalise', layer: 1, track: 'data-science', needsCustomImage: 'pandas/numpy' },
  { slug: 'nlp-tokenize-punctuation', layer: 1, track: 'nlp-text' },
  { slug: 'nlp-suffix-stemmer', layer: 1, track: 'nlp-text' },
  { slug: 'nlp-stopword-filter', layer: 1, track: 'nlp-text' },
  { slug: 'nlp-ngram-counts', layer: 1, track: 'nlp-text' },
  { slug: 'nlp-bag-of-words', layer: 1, track: 'nlp-vectors' },
  { slug: 'nlp-tfidf', layer: 1, track: 'nlp-vectors' },
]);

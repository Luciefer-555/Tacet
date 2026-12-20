// Layer 3 of the problem library: the big concepts, staged in build order.
// A transformer encoder built one block at a time, and a text-search pipeline
// from raw text to ranked results. See docs/STAGED_PROBLEMS.md, "Problem library".
import { defineLibrarySuite } from './problem-library/suite.mjs';

defineLibrarySuite([
  {
    slug: 'staged-tiny-transformer', layer: 3, track: 'transformer',
    stages: [
      'Tokenization',
      'Embeddings',
      'Positional encoding',
      'Scaled dot-product attention',
      'Masking',
      'Multi-head attention',
      'Feed-forward block',
      'Residual and layer norm',
      'One encoder block',
      'Full forward pass',
    ],
  },
  {
    slug: 'staged-nlp-search-pipeline', layer: 3, track: 'nlp-pipeline',
    stages: ['Normalise', 'Tokenize', 'Stem', 'Vocabulary', 'Bag of words', 'TF-IDF', 'Cosine similarity', 'Tiny search'],
  },
]);

// Layer 3 of the problem library: the big concepts, staged in build order.
// A transformer encoder built one block at a time. See docs/STAGED_PROBLEMS.md,
// "Problem library".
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
]);

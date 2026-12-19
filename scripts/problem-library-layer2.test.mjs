// Layer 2 of the problem library: small models from scratch in pure Python
// lists, staged in build order. See docs/STAGED_PROBLEMS.md, "Problem library".
import { defineLibrarySuite } from './problem-library/suite.mjs';

defineLibrarySuite([
  {
    slug: 'staged-tiny-neural-net', layer: 2, track: 'small-models',
    stages: ['Forward pass', 'Cross-entropy loss', 'Backward pass', 'One training step', 'Training loop'],
  },
  {
    slug: 'staged-tiny-rnn', layer: 2, track: 'small-models',
    stages: ['One RNN cell', 'Unrolled forward pass', 'Loss over a sequence', 'Backward through time'],
  },
  {
    slug: 'staged-tiny-cnn', layer: 2, track: 'small-models',
    stages: ['Valid 2D convolution', 'Padding and stride', 'Pooling', 'Flatten', 'Forward pass'],
  },
]);

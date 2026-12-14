// API tests need a build, but never use the rendered fonts.
module.exports = Object.fromEntries([
  ['Geist', '100..900'], ['Geist+Mono', '100..900'], ['Instrument+Serif', '400'],
].map(([family, weight]) => [
  `https://fonts.googleapis.com/css2?family=${family}:wght@${weight}&display=swap`,
  `@font-face { font-family: '${family.replaceAll('+', ' ')}'; src: local('Arial'); }`,
]));

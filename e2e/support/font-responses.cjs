// Browser tests exercise layout and behavior without depending on Google Fonts.
module.exports = Object.fromEntries([
  ['Geist', '100..900'], ['Geist+Mono', '100..900'], ['Instrument+Serif', '400'], ['Bricolage+Grotesque', '200..800'],
].map(([family, weight]) => [
  `https://fonts.googleapis.com/css2?family=${family}:wght@${weight}&display=swap`,
  `@font-face { font-family: '${family.replaceAll('+', ' ')}'; src: local('Arial'); }`,
]));

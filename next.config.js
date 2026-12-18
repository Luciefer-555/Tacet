/** @type {import('next').NextConfig} */
const { securityHeaders, pacmanHeaders } = require('./lib/securityHeaders.cjs');

const e2eDistDir = process.env.NEXT_DIST_DIR === '.next-e2e';

const nextConfig = {
  reactStrictMode: true,
  // sql.js initializes its own CommonJS module and WASM runtime.
  serverExternalPackages: ['sql.js'],
  distDir: process.env.NEXT_DIST_DIR || '.next',
  typescript: {
    // Next appends its generated type paths to whichever tsconfig it is given.
    // Pointed at the shared tsconfig.json, the e2e build added .next-e2e entries
    // there, so a stale e2e build then broke `tsc --noEmit` for the whole repo
    // with TS2307 on routes that no longer exist. The e2e build gets its own file
    // to patch instead.
    ...(e2eDistDir ? { tsconfigPath: 'tsconfig.e2e.json' } : {}),
  },
  images: {
    domains: ['images.unsplash.com', 'source.unsplash.com'],
  },
  experimental: {
    agentUpgrade: 'security',
  },
  // Every route, pages and API alike. No CORS header is set anywhere: the API is
  // same-origin only. See lib/securityHeaders.cjs.
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders(process.env) },
      // More specific last: Next applies every matching entry in order, so this
      // overrides the Permissions-Policy above for the debate round alone. It
      // is the only route in the application allowed to open a microphone, and
      // only to this origin. See lib/securityHeaders.cjs for why.
      { source: '/pacman/:path*', headers: pacmanHeaders(process.env) },
      { source: '/pacman', headers: pacmanHeaders(process.env) },
    ];
  },
  // Add any other Next.js config options here
};

module.exports = nextConfig;

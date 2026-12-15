/**
 * Response security headers, applied to every route by next.config.js.
 *
 * CommonJS because next.config.js is, and the header policy belongs next to the
 * tests that check it rather than inline in the config.
 *
 * There is deliberately no CORS header anywhere. The API is same-origin only:
 * sessions ride an httpOnly, SameSite=Lax cookie, so a cross-origin page cannot
 * read a response without an Access-Control-Allow-Origin the browser never gets.
 * Adding one would hand any site the ability to read a student's submissions.
 */

/** Setting this to "on" adds the Content-Security-Policy. Off by default. */
const CSP_FLAG = 'TACET_CSP';

// next/image is configured for these hosts in next.config.js; the policy agrees.
const IMAGE_HOSTS = ['https://images.unsplash.com', 'https://source.unsplash.com'];

/**
 * The policy. Kept here so a change is reviewable and testable rather than a
 * string edited in place in the config.
 *
 * `'unsafe-inline'` for scripts is not something to be happy about: Next's App
 * Router inlines its bootstrap and flight data, and a nonce needs middleware on
 * every request. That is the reason the whole policy sits behind a flag — turn it
 * on in staging, watch the console for violations, then decide whether to pay for
 * nonce middleware before the pilot.
 */
function contentSecurityPolicy(env = process.env) {
  const isProduction = env.NODE_ENV === 'production';

  const scriptSrc = ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"];
  // The dev server's HMR client and React refresh both need eval.
  if (!isProduction) scriptSrc.push("'unsafe-eval'");

  const directives = {
    'default-src': ["'self'"],
    'script-src': scriptSrc,
    // Tailwind and the CodeMirror themes inject style attributes at runtime.
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', ...IMAGE_HOSTS],
    'font-src': ["'self'", 'data:'],
    // 'self' covers the app's own API; ws: is the dev server's HMR socket.
    'connect-src': isProduction ? ["'self'"] : ["'self'", 'ws:', 'wss:'],
    'worker-src': ["'self'", 'blob:'],
    'media-src': ["'self'", 'data:', 'blob:'],
    'object-src': ["'none'"],
    // A <base> tag could otherwise repoint every relative URL on the page.
    'base-uri': ["'self'"],
    // A form must not be able to post a student's work, or credentials, off-site.
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };

  const policy = Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`);
  if (isProduction) policy.push('upgrade-insecure-requests');

  return policy.join('; ');
}

/**
 * Everything a page in this application may not do. The microphone is the one
 * entry that varies by route, so it is a parameter rather than a second literal
 * - two copies of this string would drift, and the drift would be silent.
 */
function permissionsPolicy(microphone) {
  return [
    'camera=()',
    `microphone=${microphone}`,
    'geolocation=()',
    'payment=()',
    'usb=()',
    'magnetometer=()',
  ].join(', ');
}

/**
 * The headers for a given environment, in next.config.js `headers()` shape.
 */
function securityHeaders(env = process.env) {
  const headers = [
    // Stop a browser from guessing a type for an upload or a JSON response.
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    // A share link must not be frameable: a framed challenge page could be
    // overlaid to trick a student into submitting or revoking something.
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'X-DNS-Prefetch-Control', value: 'off' },
    { key: 'Permissions-Policy', value: permissionsPolicy('()') },
  ];

  // Only over HTTPS. On a plain-HTTP localhost this would pin the browser to
  // https for the whole host, including other projects on the same port.
  if (env.NODE_ENV === 'production') {
    headers.push({ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' });
  }

  if (env[CSP_FLAG] === 'on') {
    headers.push({ key: 'Content-Security-Policy', value: contentSecurityPolicy(env) });
  }

  return headers;
}

/**
 * The headers for the debate round, which is the only part of this application
 * that may open a microphone.
 *
 * `microphone=()` stays the app-wide default, and deliberately so: it means no
 * other page can open one whatever its JavaScript asks for, which is a useful
 * thing to be able to say. This route overrides exactly that one directive, and
 * to `(self)` rather than `*` - same origin only, so an embedded third party
 * still cannot. Everything else stays denied.
 *
 * Without this the feature cannot work at all: the browser refuses
 * getUserMedia at the document level, before any of the consent checks in
 * lib/pacman/mic.ts are even reached, and the only sign is a console line
 * reading "Permissions policy violation: microphone is not allowed in this
 * document."
 */
function pacmanHeaders(env = process.env) {
  return securityHeaders(env).map((header) =>
    header.key === 'Permissions-Policy'
      ? { key: header.key, value: permissionsPolicy('(self)') }
      : header,
  );
}

module.exports = { securityHeaders, pacmanHeaders, contentSecurityPolicy, CSP_FLAG, IMAGE_HOSTS };

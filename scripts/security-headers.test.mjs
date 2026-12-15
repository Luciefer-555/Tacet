import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { securityHeaders, contentSecurityPolicy, CSP_FLAG } = require('../lib/securityHeaders.cjs');

const headerMap = (env) => new Map(securityHeaders(env).map(({ key, value }) => [key, value]));

test('every response carries the baseline security headers', () => {
  const headers = headerMap({ NODE_ENV: 'production' });
  assert.equal(headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(headers.get('X-Frame-Options'), 'DENY');
  assert.equal(headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  assert.match(headers.get('Permissions-Policy'), /camera=\(\)/);
});

test('a challenge page cannot be framed, so a share link cannot be clickjacked', () => {
  const headers = headerMap({ NODE_ENV: 'production' });
  assert.equal(headers.get('X-Frame-Options'), 'DENY');
});

test('HSTS is sent in production only', () => {
  const production = headerMap({ NODE_ENV: 'production' });
  assert.match(production.get('Strict-Transport-Security'), /^max-age=\d+; includeSubDomains$/);
  // Over plain-HTTP localhost it would pin the browser to https for the whole host.
  for (const env of [{ NODE_ENV: 'development' }, { NODE_ENV: 'test' }, {}]) {
    assert.equal(headerMap(env).has('Strict-Transport-Security'), false, 'HSTS must not be set outside production');
  }
});

test('nothing opens the API up cross-origin', () => {
  for (const env of [{ NODE_ENV: 'production' }, { NODE_ENV: 'development' }]) {
    const keys = [...headerMap(env).keys()].map((key) => key.toLowerCase());
    for (const cors of ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-allow-headers']) {
      assert.ok(!keys.includes(cors), `${cors} must not be set: the API is same-origin only`);
    }
  }
});

test('the Content-Security-Policy is off unless its flag is on', () => {
  assert.equal(headerMap({ NODE_ENV: 'production' }).has('Content-Security-Policy'), false);
  const flagged = headerMap({ NODE_ENV: 'production', [CSP_FLAG]: 'on' });
  assert.ok(flagged.has('Content-Security-Policy'), `${CSP_FLAG}=on must add the policy`);
});

test('the policy allows what the app actually needs and forbids the rest', () => {
  const directives = new Map(
    contentSecurityPolicy({ NODE_ENV: 'production' })
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, ...values] = part.split(/\s+/);
        return [name, values];
      }),
  );

  assert.deepEqual(directives.get('default-src'), ["'self'"]);
  assert.deepEqual(directives.get('frame-ancestors'), ["'none'"], 'the app is never framed');
  assert.deepEqual(directives.get('object-src'), ["'none'"]);
  assert.deepEqual(directives.get('base-uri'), ["'self'"], 'a base tag must not be able to redirect relative URLs');
  assert.deepEqual(directives.get('form-action'), ["'self'"], 'a form must not be able to post credentials off-site');

  // SQL Run compiles sql.js in the browser, so WebAssembly has to be allowed.
  assert.ok(directives.get('script-src').includes("'wasm-unsafe-eval'"), 'sql.js needs WebAssembly');
  // next/image is configured for these hosts; the policy has to agree.
  assert.ok(directives.get('img-src').includes('https://images.unsplash.com'));
  assert.ok(directives.get('img-src').includes('https://source.unsplash.com'));

  assert.ok(!contentSecurityPolicy({ NODE_ENV: 'production' }).includes('*'), 'no wildcard source');
});

test('development keeps the eval the dev server needs; production does not', () => {
  assert.ok(contentSecurityPolicy({ NODE_ENV: 'development' }).includes("'unsafe-eval'"), 'the dev server needs eval');
  const production = contentSecurityPolicy({ NODE_ENV: 'production' });
  assert.ok(!/'unsafe-eval'(?!")/.test(production.replace("'wasm-unsafe-eval'", '')), 'production must not allow full eval');
});

/**
 * The microphone, allowed on exactly one route.
 *
 * `microphone=()` app-wide is the right default and stays the default: it means
 * no page in this application can open a microphone, whatever its JavaScript
 * asks for. The debate round is the one feature that must, so it gets its own
 * header, and `(self)` rather than `*` - same origin only, so an embedded
 * third party still cannot.
 *
 * This is tested rather than left to a reviewer because it is a security
 * control being relaxed, and because relaxing it everywhere would be a one-word
 * change that nothing else would catch.
 */
test('the microphone is denied everywhere by default', () => {
  const headers = headerMap({ NODE_ENV: 'production' });
  assert.match(
    headers.get('Permissions-Policy'),
    /microphone=\(\)/,
    'the app-wide default must deny the microphone',
  );
});

test('the Pac-Man route is the one place the microphone is allowed, and only to us', () => {
  const { pacmanHeaders } = require('../lib/securityHeaders.cjs');
  const headers = new Map(pacmanHeaders({ NODE_ENV: 'production' }).map(({ key, value }) => [key, value]));
  const policy = headers.get('Permissions-Policy');
  assert.match(policy, /microphone=\(self\)/, 'the debate round cannot open a microphone');
  assert.ok(!/microphone=\*/.test(policy), 'the microphone is allowed to any origin');
  // Everything else that was denied stays denied on this route too.
  for (const denied of ['camera', 'geolocation', 'payment', 'usb', 'magnetometer']) {
    assert.match(policy, new RegExp(`${denied}=\\(\\)`), `${denied} was opened up on the Pac-Man route`);
  }
});

test('next.config.js actually serves that route-specific header', () => {
  const { readFileSync } = require('node:fs');
  const config = readFileSync(new URL('../next.config.js', import.meta.url), 'utf8');
  assert.ok(/pacmanHeaders/.test(config), 'the route-specific headers are defined but never served');
  assert.ok(/\/pacman/.test(config), 'no Pac-Man source pattern in the headers list');
});

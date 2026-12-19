import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Who may run the deadline sweep (POST /api/internal/rank-sweep).
 *
 * Only the host cron, which calls the app container directly with the shared
 * secret in this header. Three refusals, each on its own:
 *  - RANK_SWEEP_SECRET unset or blank: every request is refused. A missing
 *    secret never means "open".
 *  - The header does not match: refused. The comparison hashes both sides and
 *    compares the digests with timingSafeEqual, so neither the content nor the
 *    length of the secret leaks through response timing.
 *  - The request came through a proxy: refused even with the right secret.
 *    Caddy sets X-Real-IP on everything it proxies (see Caddyfile), and its
 *    X-Forwarded-For carries the client's address. The cron calls the app on
 *    its own loopback address and never goes through Caddy. `next start` fills
 *    X-Forwarded-For from the socket when the header is absent
 *    (node_modules/next/dist/server/base-server.js), so the cron's request
 *    arrives with exactly one loopback address there, and that is the only
 *    value accepted. Caddy also answers /api/internal/* itself with a 404;
 *    this is the second layer.
 *
 * The header value is never logged or echoed.
 */

export const RANK_SWEEP_HEADER = 'x-tacet-sweep';

/** The addresses a request from inside the app container itself comes from. */
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function cameThroughProxy(headers: Headers): boolean {
  if (headers.has('x-real-ip')) return true;
  const forwardedFor = headers.get('x-forwarded-for');
  if (forwardedFor === null) return false;
  return !LOOPBACK_ADDRESSES.has(forwardedFor.trim());
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function isSweepAuthorized(headers: Headers, env: NodeJS.ProcessEnv = process.env): boolean {
  const secret = env.RANK_SWEEP_SECRET?.trim();
  if (!secret) return false;

  if (cameThroughProxy(headers)) return false;

  const supplied = headers.get(RANK_SWEEP_HEADER);
  if (!supplied) return false;

  return timingSafeEqual(digest(supplied), digest(secret));
}

export const DEFAULT_SWEEP_BATCH = 3;
export const MAX_SWEEP_BATCH = 20;

/**
 * How many challenges one sweep may start and how many running jobs it may
 * poll (RANK_SWEEP_BATCH). Small by default, so one slow ranking service call
 * cannot hold a sweep for long and the next cron tick does not pile up behind
 * it. A value that is not a whole number falls back to the default.
 */
export function sweepBatchSize(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.RANK_SWEEP_BATCH?.trim();
  if (!raw || !/^-?\d+$/.test(raw)) return DEFAULT_SWEEP_BATCH;
  return Math.min(MAX_SWEEP_BATCH, Math.max(1, Number.parseInt(raw, 10)));
}

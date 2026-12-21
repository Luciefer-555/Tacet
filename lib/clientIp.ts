/**
 * The client's address for per-IP rate limits: the X-Real-IP that Caddy sets on
 * every request it proxies, overwriting anything the client sent (Caddyfile).
 *
 * X-Forwarded-For is deliberately not a fallback. `next start` fills it from the
 * socket when it is absent, so reading it could count every user under the
 * proxy's own address. A request with no X-Real-IP did not come through Caddy;
 * all of those share the 'unknown' bucket.
 */
export function clientIp(request: Request): string {
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

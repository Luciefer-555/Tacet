export function rankingServiceHeaders(contentType?: string): Record<string, string> {
  const secret = process.env.RANKING_SERVICE_SECRET;
  if (!secret) throw new Error('RANKING_SERVICE_SECRET environment variable is missing.');

  return {
    ...(contentType ? { 'Content-Type': contentType } : {}),
    'X-Ranking-Service-Secret': secret,
  };
}

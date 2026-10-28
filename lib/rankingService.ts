import { getRequiredEnv } from '@/lib/env';

export function rankingServiceHeaders(contentType?: string): Record<string, string> {
  const secret = getRequiredEnv('RANKING_SERVICE_SECRET');

  return {
    ...(contentType ? { 'Content-Type': contentType } : {}),
    'X-Ranking-Service-Secret': secret,
  };
}

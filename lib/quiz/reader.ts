/**
 * Asks the ranking service's existing evaluator to list what an explanation
 * says about the code. It gives no verdict and no rating: lib/quiz/explanation.ts
 * settles every statement against the student's run. The quiz works without it.
 */

import { z } from 'zod';

import { rankingServiceHeaders } from '@/lib/rankingService';
import type { Claim } from './questions';

const READER_TIMEOUT_MS = 30_000;

const replySchema = z.object({
  claims: z.array(z.object({
    quote: z.string().min(1).max(500),
    kind: z.enum(['type', 'direction', 'recursion', 'sorting', 'loops_over', 'called', 'nested_loops', 'other']),
    name: z.string().max(100).nullable(),
    value: z.union([z.string().max(50), z.boolean(), z.null()]),
  })).max(20),
  injectionReason: z.string().max(300).nullable(),
});

export interface Reading {
  claims: Claim[];
  read: 'read' | 'unavailable' | 'withheld';
  injectionReason: string | null;
}

export async function readClaims({ code, language, explanation }: { code: string; language: string; explanation: string }): Promise<Reading> {
  try {
    const response = await fetch(`${process.env.RANKING_SERVICE_URL ?? 'http://localhost:8001'}/read-explanation`, {
      method: 'POST',
      headers: rankingServiceHeaders('application/json'),
      body: JSON.stringify({ code, language, explanation }),
      signal: AbortSignal.timeout(READER_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { claims, injectionReason } = replySchema.parse(await response.json());
    return { claims, read: injectionReason ? 'withheld' : 'read', injectionReason };
  } catch (error) {
    console.error('[quiz] explanation reader unavailable:', error instanceof Error ? error.name : 'unknown error');
    return { claims: [], read: 'unavailable', injectionReason: null };
  }
}

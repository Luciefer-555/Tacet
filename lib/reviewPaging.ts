import { z } from 'zod';

export const REVIEW_PAGE_SIZE_DEFAULT = 50;
export const REVIEW_PAGE_SIZE_MAX = 100;

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(REVIEW_PAGE_SIZE_MAX).default(REVIEW_PAGE_SIZE_DEFAULT),
});

/** Validate ?page=&pageSize= for reviewer lists. Returns null for invalid input (400). */
export function parseReviewPage(searchParams: URLSearchParams): { page: number; pageSize: number } | null {
  const result = pageSchema.safeParse({
    page: searchParams.get('page') ?? undefined,
    pageSize: searchParams.get('pageSize') ?? undefined,
  });
  return result.success ? result.data : null;
}

/** Fields a reviewer's ranked list row needs; code, results and attempts load on demand. */
export const REVIEW_ROW_FIELDS =
  '_id studentId language fileType status correctnessScore correctnessTier correctnessGatePassed aiScore explainScore aiRationale aiFlags aiInjectionFlagged aiInjectionReason rankStale rankingStatus submittedAt autoPromoted stagesCompleted deepestStageIndex stageTiers';

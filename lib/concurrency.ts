/**
 * Run `worker` over `items` with at most `limit` calls in flight.
 * Results keep the input order. The first rejection rejects the whole call
 * after in-flight work settles; no new items start once one has failed.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const size = Math.max(1, Math.floor(limit));
  const results = new Array<R>(items.length);
  let next = 0;
  let failure: { error: unknown } | null = null;

  async function lane() {
    while (!failure && next < items.length) {
      const index = next++;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        failure ??= { error };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane));
  if (failure) throw (failure as { error: unknown }).error;
  return results;
}

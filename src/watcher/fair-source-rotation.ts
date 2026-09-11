/**
 * Per-retailer fairness for the watcher's due-target queries (production
 * follow-up: SenHeng reaching 112 Watch Targets / SenQ reaching 47 exposed
 * that a single retailer with an unusually large candidate pool could
 * otherwise dominate a due-order query and starve every other retailer —
 * task's own "one retailer cannot monopolize cron" requirement). Pure, no
 * database — the caller supplies an already-due-ordered (oldest-checked-
 * first) candidate list; this only reshapes WHICH of those candidates make
 * the cut, never re-fetches or re-orders anything on its own.
 *
 * Two effects, applied together:
 *   1. Per-source CAP — at most `perSourceCap` candidates from any single
 *      source ever participate at all (task section 3: "bound active
 *      targets per retailer"). A source with far more candidates than the
 *      cap simply has the REST excluded from this selection — they remain
 *      real `discovered_pages` rows (never deleted), just not currently
 *      active/rotating; a later call (once earlier ones clear their due
 *      interval) can surface a different subset over time.
 *   2. Round-robin across sources — within the capped pool, one candidate
 *      is taken from each source in turn (repeating rounds) rather than
 *      exhausting one source's entire allotment before moving to the
 *      next. Combined with the caller's own due-ordering (oldest-checked
 *      first within each source), this is "choose retailer/source fairly
 *      -> choose due target within that retailer" (task section 4),
 *      without rebuilding the scheduler itself.
 */

export function selectFairlyAcrossSources<T>(
  dueOrderedItems: readonly T[],
  getSourceId: (item: T) => string,
  perSourceCap: number,
  overallLimit: number
): T[] {
  if (overallLimit <= 0 || perSourceCap <= 0) {
    return [];
  }

  const bySource = new Map<string, T[]>();

  for (const item of dueOrderedItems) {
    const sourceId = getSourceId(item);
    let bucket = bySource.get(sourceId);

    if (!bucket) {
      bucket = [];
      bySource.set(sourceId, bucket);
    }

    if (bucket.length < perSourceCap) {
      bucket.push(item);
    }
  }

  const sourceIds = Array.from(bySource.keys());
  const result: T[] = [];

  for (let round = 0; result.length < overallLimit; round += 1) {
    let addedThisRound = false;

    for (const sourceId of sourceIds) {
      const bucket = bySource.get(sourceId)!;

      if (round < bucket.length) {
        result.push(bucket[round]);
        addedThisRound = true;

        if (result.length >= overallLimit) {
          break;
        }
      }
    }

    if (!addedThisRound) {
      break;
    }
  }

  return result;
}

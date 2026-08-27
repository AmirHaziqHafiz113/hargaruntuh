/**
 * Generic bounded-attempt loop — the fix for the invocation-cap starvation
 * bug. No database, no scheduler-specific types: purely generic, so it is
 * trivially unit-testable without touching supabaseAdmin, the source
 * registry, or runRegisteredSource().
 *
 * The bug: applying MAX_SOURCES_PER_INVOCATION directly as a SQL `.limit()`
 * on the due-candidate query means the cap is spent on whatever the first N
 * DB rows happen to be, ordered by how overdue they are — including rows
 * that turn out to be unregistered or environment-blocked once evaluated in
 * code (registry/environment runnability cannot be expressed in SQL). A
 * batch of such rows at the front of the queue would starve a genuinely
 * runnable source sitting right behind them.
 *
 * The fix: fetch a larger candidate window (CANDIDATE_FETCH_LIMIT, in
 * config.ts) and walk it here, skipping candidates `countsTowardCap` says
 * don't actually count (e.g. outcome "not_due") for free, and stopping only
 * once `maxAttempts` candidates that DO count have actually been processed
 * — never examining a candidate at all once that cap is reached, so an
 * unprocessed row is simply left for the next scheduler invocation rather
 * than partially considered.
 */
export async function processWithAttemptCap<TCandidate, TResult>(
  candidates: readonly TCandidate[],
  process: (candidate: TCandidate) => Promise<TResult>,
  countsTowardCap: (result: TResult) => boolean,
  maxAttempts: number
): Promise<TResult[]> {
  const results: TResult[] = [];
  let attempted = 0;

  for (const candidate of candidates) {
    if (attempted >= maxAttempts) {
      break;
    }

    const result = await process(candidate);

    results.push(result);

    if (countsTowardCap(result)) {
      attempted += 1;
    }
  }

  return results;
}

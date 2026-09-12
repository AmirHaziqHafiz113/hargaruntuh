/**
 * Temporary diagnostic timing for the public-site outage investigation
 * (production incident: public pages timing out / 524s after the
 * canonical-product-identity multi-listing change). Logs
 * `[public-perf] route=... stage=... ms=...` around the expensive
 * server-side data stages so the actual slow stage can be identified from
 * real request logs. Never logs personal/sensitive data — only a route
 * path, a fixed stage label, and a duration in milliseconds.
 *
 * Intentionally lightweight and easy to remove once the incident is
 * resolved and confirmed stable — not meant as permanent observability
 * infrastructure (see src/lib/observability/usage-events.ts for that).
 */
export async function withPublicPerfLog<T>(route: string, stage: string, run: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();

  try {
    return await run();
  } finally {
    console.log(`[public-perf] route=${route} stage=${stage} ms=${Date.now() - startedAt}`);
  }
}

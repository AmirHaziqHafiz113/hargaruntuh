# Price & Market Intelligence

One deterministic layer between "Apify found a candidate" and "the AI judge looks at it". It answers: what does this
normally cost, is today's price unusual, what do credible Malaysian retailers charge, and how strong is that evidence.
It extends the existing Shopee pipeline (`runShopeeDealPipeline`, the bounded retail-benchmark provider, the DeepSeek
judge, `deals.reason`) — there is no second deal engine.

## Principles (each is tested)
one observation != a trend · seller original price != market reference · one unknown retailer != a trusted market ·
similar product != same product · ambiguous variant != exact variant · clicks != purchases · RRP != normal selling
price · missing evidence != a bad deal.

## Layers (src/intelligence/)
| Module | Role |
|---|---|
| `history.ts` | Window medians/lows (7/30/60/90d), previous low, volatility, position label, evidence quality. A window is reported only with ≥3 samples on ≥3 days covering ≥50% of it; `meaningful` needs ≥6 samples, ≥5 days, ≥14d span, last point ≤3d old. |
| `product-history.ts` | Cheapest-per-day series across variant-safe sibling listings of a canonical product; ambiguous/mismatched siblings are excluded and reported. |
| `variant.ts` | exact / likely_same / ambiguous / unknown / mismatched (rejected). Capacity, storage, wattage, size… |
| `observation-policy.ts` | THE retailer/evidence quality policy: HIGH / MEDIUM / LOW / rejected. |
| `market-stats.ts` | Robust median, outliers, retailer diversity (distinct hosts), confidence (1 retailer = LOW, 2 = MEDIUM, 3 = HIGH), RRP kept separate. |
| `fusion.ts` | Reference price, confidence, deal confidence and `safeForAutomatedActivation`. |
| `explain.ts`, `snapshot.ts` | Deterministic explanations and the compact snapshot stored in `deals.reason.priceIntelligence`. |
| `cached-observations.ts` | The bounded provider's `fetchCached` seam: stored observations + existing Cheapskit data; persistence of accepted observations. |
| `refresh-*.ts`, `backfill.ts` | Scheduled refresh policy/job, DB-only backfill from stored deal evidence. |

## Evidence hierarchy
1. credible current market evidence (≥ MEDIUM) + meaningful Cheapskit history — strongest; 2. market alone;
3. meaningful history alone — capped at MEDIUM and stricter (≥20% below typical AND at/near its historical low);
4. official RRP — supporting only (caps a reference above it, lifts MEDIUM→HIGH); 5. seller `original_price` — display/prefilter only.
Agreement of market and history → 60/40 blend and +1 confidence tier; disagreement → the lower reference and −1 tier.

## Where it plugs in
`analyze.ts` (automated runs only): fuse → only a SAFE fusion supplies the reference and the independent evidence an
automated deal needs → the judge receives the deterministic summary but is never reached when the gate is false.
`apify-verification.ts`: cached evidence read (stored observations, 1 request) before live acquisition; accepted live
observations written back (1 optional request); history read once for an existing listing (none for a new one).
An outage is `null` ("no information"): it blocks nothing that qualified on other evidence and never expires a deal.

## Refresh job
Ordinary cron tick, one in 30 (minute 07/37). That minute is a BACKGROUND tick (see `tick-policy.ts`): the watcher family
does not share the invocation, so the job reaches the shared ScheduledInvocationBudget with its full headroom; it still
runs only when both that budget and the real request meter have room for its worst case (18). One product per run chosen by interest
(active deal > planned Smart Discovery target > clicks > recently discovered), TTL by interest, failure back-off, a daily
cap on attempts. `MARKET_INTELLIGENCE_DISABLED=true` stops it. Housekeeping has its own slot (minute 17, DB only, never in
the same tick as a live refresh): retention at 03:17 UTC (observations older than 120 days, bounded batch; price_history is
never touched) and backfill at 01/07/13/19:17 UTC (stored deal evidence → observations, bounded to 30 deals, idempotent).

## Cron tick policy (CPU hardening)
The cron fires every minute but a tick does at most ONE substantial background workload, chosen from the clock alone:
planner (min % 10 == 0) > market-intelligence (min % 30 == 7) > maintenance (min 17, retention/backfill hours only) >
Shopee refresh enqueue (min % 15 == 11). Slots are disjoint; priority order resolves any future overlap. A due Shopee
acquisition pre-empts everything (dedicated invocation). Every phase logs `[cron-phase] name=… elapsedMs=… requests=…`
(`elapsedMs` is wall-clock, frozen during pure JS on Workers — read it together with `requests`).

# Smart Discovery Engine

Decides **what the daily Shopee run searches**. The existing pipeline (prefilter, independent market evidence,
DeepSeek judge, activation thresholds, affiliate generation, price history, Apify budget, request envelope)
still decides **whether anything is a real deal**. Discovery never touches those.

## Flow

```
run N finishes ──► outcome recorded on its selection (1 request, inside the run's reserved tail)
standard tick (minute % 10 == 0, budget-gated) ──► rank targets ──► DeepSeek picks 1 of top 8 (optional)
                                                   ──► store ONE planned selection
run N+1 (scheduled) ──► reads the planned selection (1 request) ──► Apify searches that keyword
```

Planning runs in an ordinary cron tick, never inside the dedicated Shopee acquisition invocation, so the
Workers Free envelope of that run (≤ 42) is untouched apart from the two single-request touch points above.

## Keyword precedence

1. A manual **Run Now** (or any non-scheduled run): `APIFY_SEARCH_KEYWORD` — unchanged.
2. A scheduled run with a valid planned target (including a one-time admin override): the planned keyword.
3. Otherwise (nothing planned, tables missing, planned target disabled, keyword fails validation,
   `DISCOVERY_ENGINE_DISABLED=true`): `APIFY_SEARCH_KEYWORD`.

`APIFY_SEARCH_KEYWORD` therefore stays set as the manual/emergency/development fallback.

## Scoring (src/discovery/scoring.ts, weights in src/discovery/config.ts)

`final = performance + opportunity + exploration − recencyPenalty − failurePenalty − diversityPenalty`

* performance: Bayesian-smoothed activation rate, prefilter pass rate, evidence coverage, deal quality, and
  capped/windowed affiliate clicks (an interest signal, never sales).
* opportunity: admin/strategic `priority`.
* exploration: grows with uncertainty (few searches) and staleness (long unsearched), scaled by `exploration_weight`.
* recency: cooldown after a search + frequency penalty. diversity: repeated categories in the last 7 selections.
* failure: only after 3 evaluated searches; proportional to the smoothed share of empty searches; insufficient
  market evidence is a small coverage penalty. `deferred_budget`, `ai_unavailable` and `failed` are
  *operational*: recorded, never counted for or against a target.

## Tables (migration 0032, additive)

`discovery_targets` (the allowed pool) and `discovery_selections` (every planning decision and, once consumed,
its outcome and import run). A unique partial index keeps exactly one `planned` row. Performance is derived, not stored.

## Future intelligence agents

`src/discovery/recommendations.ts` is the only intended entry for an external agent: validated keyword/category,
priority capped at 70, `source = 'intelligence'`. It can edit the allowed pool only; selection rules still decide
whether and when a target is searched.

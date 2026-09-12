# Cheapskit deployment checklist

Standard procedure for every deploy, added after the recurring
"tests pass → deploy → unrelated route breaks" pattern.

1. `git status` — confirm nothing unexpected is staged/uncommitted.
2. Verify migration requirements: `npm run check:schema` (needs
   `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SECRET_KEY` in the environment).
   Read the CORE SCHEMA section — it must be all `OK`. Read the OPTIONAL
   CAPABILITIES section to know which features are live vs. degraded.
3. If a migration is genuinely needed for this change, apply **only** that
   one explicit, reviewed migration file — never `supabase db push` blindly,
   never as a side effect of this checklist.
4. `npm run verify:release` — runs vitest, `tsc --noEmit`, `eslint`, the
   Vinext build, the schema check (blocks on CORE schema only), and a local
   Vinext smoke test (real HTTP requests against a locally-started server).
   Fix whatever fails before continuing.
5. Deploy (`npm run deploy:vinext`, or your normal flow).
6. `SMOKE_BASE_URL=https://cheapskit.com npm run verify:production` —
   hits the real deployed routes and reports status + duration for each.
7. Watch 3-5 scheduled (cron) ticks in your Cloudflare dashboard /
   `wrangler tail`.
8. Confirm none of the following appear in that window:
   - "Exceeded CPU Limit"
   - repeated 5xx on any route
   - 524 (Cloudflare timeout)
9. Manually exercise one real Admin feature that touches the area you
   changed (e.g. `/admin/sources/shopee` if you touched Shopee refresh).
10. Done — note anything unusual in the deploy log/PR for the next person.

## What `verify:release` actually checks

| Stage | Command | Blocks release on |
|---|---|---|
| Tests | `vitest run --no-file-parallelism` | any failing test |
| Types | `tsc --noEmit` | any type error |
| Lint | `eslint .` | any lint error (warnings do not block) |
| Build | `npm run build:vinext` | a failed build |
| Schema | `node scripts/check-schema.mjs --fail-on-core-missing` | a missing **core** table (`products`, `listings`, `deals`, `marketplaces`) — a missing **optional** table (e.g. `shopee_listing_refresh_state`) is reported but never blocks the release |
| Local smoke | `node scripts/smoke-local.mjs` | a real HTTP 5xx/timeout/unexpected redirect against a locally-started Vinext server on `/`, `/deals`, `/products`, `/search`, `/search?q=senq`, `/how-it-works`, `/admin` |

Run `npm run verify:release -- --skip-smoke` to skip the local-smoke stage
(e.g. in a sandbox that can't bind a local port).

## Related commands

- `npm run check:schema` — schema check on its own, human-readable report.
- `npm run verify:production` — the same route list, against a real deployed
  `SMOKE_BASE_URL`. Never embeds an admin password/token; the one
  authenticated-only route checked (`/admin`) is asserted against its
  expected unauthenticated redirect, not by logging in.
- `npm run verify:local-smoke` — the local-smoke stage on its own.

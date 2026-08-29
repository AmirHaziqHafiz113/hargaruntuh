# Social publishing setup — X and Threads

Internal developer note for `src/social/providers/x/` and
`src/social/providers/threads/`. No credentials, tokens, or account
identifiers appear in this file — every requirement below is a *type* of
value or a *step* to perform, not a value itself. Nothing in this codebase
is configured with real credentials today; `isXPublisherConfigured()` and
`isThreadsPublisherConfigured()` both return `false` until someone sets the
environment variables described below in a real deployment.

This document doesn't cover the outbox/retry/claim architecture — see
`src/social/publisher.ts` and `src/social/publishing/*` for that. It only
covers what's specific to standing up the two provider integrations for
real, in production.

## X (`src/social/providers/x/`)

### Account/app setup

1. An X Developer account (developer.x.com) with API access.
2. A Project and an App inside that Project (X's API access is scoped to
   apps, not accounts).
3. **API access tier**: X's tiering has changed multiple times and, per
   third-party reporting as of this research, the historical free tier for
   new developers was discontinued in favor of pay-per-usage billing
   (charged per post read/created), with legacy Basic/Pro subscription
   tiers grandfathered for existing subscribers only. `developer.x.com`'s
   pricing pages returned an HTTP 402 during this task's research, which is
   itself consistent with that direction but is not a substitute for
   checking the live X Developer Portal. **Before enabling this
   integration for real, confirm the current access tier and its cost in
   the X Developer Portal directly** — do not assume free posting access.
   If per-post billing is in effect, note that Cheapskit's captions
   normally include a destination URL, which some third-party sources
   describe as carrying an additional per-post surcharge; confirm this too
   before enabling automated posting at any volume.

### OAuth scopes

Posting requires **user-context** authorization (not app-only/bearer
auth) via OAuth 2.0 Authorization Code with PKCE, requesting scopes:

- `tweet.read`
- `tweet.write`
- `users.read`
- `offline.access` — required to receive a `refresh_token`; omit only if
  refresh is deliberately out of scope

### Callback URL

The app's "User authentication settings" in the X Developer Portal must
have a callback/redirect URI registered that matches whatever URI the
authorization-code exchange uses. This is a one-time app-console setting,
not something `XPublisher` reads at runtime — `XPublisher`
(`src/social/providers/x/publisher.ts`) never performs the OAuth
authorization step itself, only the token-consuming publish call.

### Credentials/tokens this codebase expects

`src/social/providers/x/config.ts` reads these (conceptually — none are
set anywhere today):

- `X_ACCESS_TOKEN` — a user-context OAuth 2.0 access token with the scopes
  above. This alone is enough for `isXPublisherConfigured()` to return
  `true` and for `XPublisher` to attempt a publish call.
- `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_REFRESH_TOKEN` — informational only
  in this codebase today (`hasXRefreshCredentials()`); see the limitation
  below.

### Token refresh / persistence limitation — NOT implemented

X's OAuth 2.0 refresh flow (`POST https://api.x.com/2/oauth2/token` with
`grant_type=refresh_token`, HTTP Basic auth using `client_id`/
`client_secret` for confidential clients) issues a **new** access token
and, per standard OAuth 2.0 refresh-grant semantics, is commonly
understood to rotate the `refresh_token` value as well. That means a
correct refresh implementation must durably persist the *new*
`refresh_token` somewhere it will be read from on the next refresh — not
just the new access token.

Cheapskit's current provider configuration is Cloudflare Worker
environment variables (`process.env`), which cannot be rewritten at
runtime by the Worker itself. There is no secret store wired into this
codebase that a `fetch` handler could safely write a rotated token into.
Implementing refresh here today would mean either (a) silently discarding
the rotated `refresh_token` and breaking future refreshes, or (b) using a
stale `refresh_token` that may already be invalid — both unsafe. So
`EnvXAccessTokenProvider` (`src/social/providers/x/token-provider.ts`) is
read-only: it returns whatever `X_ACCESS_TOKEN` currently holds, and never
attempts a refresh.

**Before production use**: either (a) manually rotate `X_ACCESS_TOKEN` on
a schedule shorter than its expiry, outside of this codebase, or (b) add a
durable secret store (e.g. a KV/D1-backed token record) and implement
refresh against it as a deliberate follow-up — do not attempt to fake this
with env vars.

### Idempotency

X's `POST /2/tweets` create-post endpoint has no documented client-supplied
idempotency mechanism (no `Idempotency-Key`-style header in the official
docs). `SocialPublishInput.idempotencyKey`
(`src/social/publisher.ts`) is still passed through the publish contract
for a future provider that might support one, but `XPublisher` does not
send it anywhere. The practical consequence: if the Worker crashes *after*
X accepts a post but *before* Cheapskit records success, a retry will
create a **second** real tweet — this is a known, accepted edge case,
guarded only by Cheapskit's own outbox claim/attempt-count state (see
`src/social/publishing/claim.ts`), not by anything X provides.

## Threads (`src/social/providers/threads/`)

### Account/app setup

1. A Meta Developer account and a Meta App with the **Threads use case**
   added (a plain Facebook/Instagram app is not sufficient — the Threads
   API is exposed under its own use case in the App Dashboard).
2. To publish on behalf of any account other than a "Threads tester" added
   to the app, the app must pass **App Review** for each permission it
   requests, then be published.

### Required permissions

- `threads_basic` — required for all Threads API endpoints
- `threads_content_publish` — required specifically for the
  container/publish endpoints this codebase calls

### OAuth redirect / user authorization

Threads authorization is Meta's standard OAuth 2.0 authorization-code
flow: the user is sent to Threads' authorization window, grants the
requested permissions, and Meta redirects back to a registered redirect
URI with a code, which is exchanged for a short-lived access token. As
with X, this exchange step is a one-time app-console/setup concern —
`ThreadsPublisher` (`src/social/providers/threads/publisher.ts`) only
consumes an already-issued token, it never runs this flow.

### Credentials/tokens this codebase expects

`src/social/providers/threads/config.ts` reads these (conceptually — none
are set anywhere today):

- `THREADS_USER_ID` — the Threads user id the container/publish calls are
  scoped to (`/{threads-user-id}/threads`, `/{threads-user-id}/threads_publish`).
- `THREADS_ACCESS_TOKEN` — a long-lived Threads access token with
  `threads_basic` + `threads_content_publish`.

Unlike X, **both** must be present for `isThreadsPublisherConfigured()` to
return `true` — the user id is structurally part of the endpoint path, not
just an auth detail.

### Token lifetime / refresh requirements

- A freshly-issued short-lived token is valid for **1 hour** and must be
  exchanged for a long-lived token before use here.
- A long-lived token is valid for **60 days**, and can be refreshed
  (`GET /refresh_access_token?grant_type=th_refresh_token`) to extend it a
  further 60 days — but only once the token is at least 24 hours old and
  not yet expired.
- Threads has **no separate `refresh_token`** the way X does — "refreshing"
  replaces the *same* `THREADS_ACCESS_TOKEN` value in place with a new,
  longer-lived value for that same token.
- For accounts with public profiles, refreshing also extends the
  underlying permission grant to 90 days; private-profile accounts must
  re-grant permissions manually once they expire.

### Token refresh / persistence limitation — NOT implemented

Because refresh replaces the *same* secret value, implementing it safely
still requires writing the new token back to wherever `THREADS_ACCESS_TOKEN`
is read from — which, same as X, is a Cloudflare Worker env var that this
codebase cannot rewrite at runtime. `EnvThreadsAccessTokenProvider`
(`src/social/providers/threads/token-provider.ts`) is read-only for the
same reason `EnvXAccessTokenProvider` is. **Before production use**: either
manually refresh `THREADS_ACCESS_TOKEN` before its 60-day expiry (outside
this codebase), or add a durable secret store and implement the refresh
call against it as a deliberate follow-up.

### Container-reuse-on-retry — not solved, documented only

Publishing is two calls: create a container, then publish it
(`src/social/providers/threads/client.ts`). If the container succeeds but
the publish call fails, Cheapskit does not persist the resulting
`container_id` anywhere (no schema field holds it), and the official docs
don't document a guaranteed reuse/expiry window for an unpublished
container. So every retry — even one immediately following a partial
failure — creates a **brand-new** container from scratch via a fresh
`POST /{threads-user-id}/threads` call, rather than attempting to resume
publishing the earlier one. This is a deliberate simplification, not an
oversight: adding container-id persistence would require a schema change
this task's scope explicitly discourages absent a clear need.

## Before either provider goes live

1. Set the real environment variables in the Cloudflare Worker's secret
   configuration (`wrangler secret put ...`), never committed to the repo.
2. Confirm `isXPublisherConfigured()` / `isThreadsPublisherConfigured()`
   report `true` via `/admin/social`'s readiness card
   (`src/components/admin/social/SocialProviderReadinessCard.tsx`) — this
   reads local config presence only, never contacts either provider.
3. Explicitly set `SOCIAL_PUBLISHING_ENABLED=true`
   (`src/social/publishing/feature-flag.ts`) — a provider being configured
   does **not** enable publishing by itself; both gates are independently
   required (`src/social/publishing/registry.ts`).
4. Resolve the token-refresh persistence gap for whichever provider(s) will
   run unattended for longer than their token lifetime, per the sections
   above — otherwise plan for manual token rotation before expiry.

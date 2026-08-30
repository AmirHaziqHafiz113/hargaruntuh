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
2. A Project and an App inside that Project, of type **Web App /
   Automated App / Bot** — a confidential client, meaning it receives a
   Client Secret and can authenticate with HTTP Basic auth (see "Token
   exchange authentication" below). Set the app's permissions to **Read
   and Write**.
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
- `offline.access` — required to receive a `refresh_token`

All four are requested unconditionally by
`src/social/providers/x/oauth/config.ts`'s `X_OAUTH_SCOPES` — there is no
partial-scope mode.

### Callback URL

Must be registered **exactly** as:

```
https://cheapskit.com/api/auth/x/callback
```

in the app's "User authentication settings" in the X Developer Portal.
This exact string is a hardcoded constant
(`X_OAUTH_REDIRECT_URI` in `src/social/providers/x/oauth/config.ts`), used
identically to build the authorize URL
(`src/app/api/admin/social/x/connect/route.ts`) and as the `redirect_uri`
sent to the token endpoint (`src/social/providers/x/oauth/token-exchange.ts`)
— OAuth 2.0 requires both to match the registered value exactly, and this
codebase never derives it from a request header.

### The Connect flow — how a real connection is established

1. A signed-in Cheapskit admin visits `/admin/social` and, once the
   prerequisites below are met, clicks **Sambung X** — a link to
   `GET /api/admin/social/x/connect` (admin-gated via `requireAdmin()`).
2. That route generates a random `state` and PKCE `code_verifier`
   (`src/social/providers/x/oauth/pkce.ts`), derives the S256
   `code_challenge`, encrypts `{state, codeVerifier, issuedAt}` into a
   short-lived (~10 minute) HttpOnly cookie
   (`src/social/providers/x/oauth/transaction.ts`), and redirects the
   browser to X's authorize screen.
3. The admin approves (or denies) access on X's own consent screen.
4. X redirects back to `GET /api/auth/x/callback`
   (`src/app/api/auth/x/callback/route.ts`), which validates the
   transaction cookie and `state`, exchanges the authorization code for
   tokens, encrypts them, and persists them to the
   `social_provider_credentials` table (see
   `supabase/migrations/0018_social_provider_credentials.sql`).
5. The admin lands back on `/admin/social` with a plain outcome indicator
   (`?x=connected`/`denied`/`expired`/`error`/`not_configured`) — never a
   raw provider error message.

**Prerequisites** (both required before the Connect button even renders —
`src/components/admin/social/XConnectionPanel.tsx`):

- `X_CLIENT_ID` and `X_CLIENT_SECRET` set (`isXAppConfigured()`,
  `src/social/providers/x/oauth/config.ts`).
- `SOCIAL_TOKEN_ENCRYPTION_KEY` set to a base64-encoded 32-byte (256-bit)
  key (`isSocialTokenEncryptionConfigured()`,
  `src/security/crypto/config.ts`) — generate one with, e.g.,
  `openssl rand -base64 32`, and store it only as a Cloudflare Worker
  secret (`wrangler secret put SOCIAL_TOKEN_ENCRYPTION_KEY`), never in the
  repo.

None of these three are set anywhere in this codebase today — the Connect
button does not render in this environment.

### Token exchange authentication

`POST https://api.x.com/2/oauth2/token` — confirmed directly against
X's official OAuth 2.0 docs (docs.x.com): confidential clients (this
app's type) authenticate via HTTP Basic auth,
`Authorization: Basic base64(client_id:client_secret)`, with `client_id`
omitted from the request body when Basic auth is used (X's own documented
curl example for the refresh grant omits it) — see
`src/social/providers/x/oauth/token-exchange.ts`'s own doc for the full
citation and the one field-name detail (the success response shape) that
had to be inferred from standard OAuth 2.0 convention rather than a
literal X example, since the fetched docs pages did not show one
verbatim. Verify against a real (non-production) token exchange before
depending on it at production volume.

### Durable token storage and refresh — IMPLEMENTED

Unlike the rest of this document (which mostly describes *pending*
production-readiness work), X's OAuth tokens ARE durably, encryptedly
stored and refreshed by this codebase already:

- Tokens are encrypted with AES-256-GCM
  (`src/security/crypto/token-cipher.ts`, keyed by
  `SOCIAL_TOKEN_ENCRYPTION_KEY`) before being written to
  `social_provider_credentials` (`src/social/publishing/credentials/repository.ts`).
- `DurableXAccessTokenProvider`
  (`src/social/providers/x/token-provider.ts`, the default `XPublisher`
  now uses) decrypts the stored access token, and — when within 5 minutes
  of expiry or already expired — calls the refresh grant, persisting
  whatever X returns. If X returns a new `refresh_token`, THAT replaces
  the stored one; if it omits one, the existing stored refresh token is
  kept.
- A concurrent-refresh race is guarded by a conditional DB update (mirrors
  `src/social/publishing/claim.ts`'s pattern) but not fully eliminated —
  see that file's own module doc for the documented remaining race window
  and why closing it fully needs a distributed lock, out of scope here.
- A legacy static `X_ACCESS_TOKEN` env var is still supported as a
  fallback (`EnvXAccessTokenProvider`) when no durable credential has ever
  been connected — useful for local development, never a substitute for
  the real Connect flow in production.

### Disconnecting

`/admin/social`'s connection panel offers **Putuskan Sambungan**
(Disconnect), which clears the encrypted tokens locally
(`revokeSocialProviderCredential`) and makes publishing unavailable
immediately. This is a **Cheapskit-local** disconnect only — no official
X token-revocation endpoint behavior was confirmed during this task's
research, so this codebase does not call out to X to invalidate the token
on X's own side. The token remains valid on X's side until it naturally
expires; if immediate remote revocation matters, do it manually via the X
Developer Portal / the account's own connected-apps settings.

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

1. Set the real environment variables/secrets in the Cloudflare Worker's
   secret configuration (`wrangler secret put ...`), never committed to
   the repo: for X, `X_CLIENT_ID`, `X_CLIENT_SECRET`, and
   `SOCIAL_TOKEN_ENCRYPTION_KEY` (the connect flow supplies the tokens
   themselves — nothing to hand-set there); for Threads,
   `THREADS_USER_ID`/`THREADS_ACCESS_TOKEN` directly (Threads has no
   built-in Connect flow in this codebase yet).
2. For X: have an admin actually click **Sambung X** on `/admin/social`
   and complete the consent flow — setting the three env vars above only
   makes the Connect button APPEAR (`isXAppConfigured() &&
   isSocialTokenEncryptionConfigured()`), it does not itself establish a
   connection. Confirm the panel shows "Bersambung" with a "Sah" token
   status afterward.
3. For Threads: confirm `isThreadsPublisherConfigured()` reports `true`
   via `/admin/social`'s readiness card
   (`src/components/admin/social/SocialProviderReadinessCard.tsx`) — this
   reads local config presence only, never contacts Threads.
4. Explicitly set `SOCIAL_PUBLISHING_ENABLED=true`
   (`src/social/publishing/feature-flag.ts`) — a provider being connected/
   configured does **not** enable publishing by itself; both gates are
   independently required (`src/social/publishing/registry.ts`).
5. Resolve Threads' token-refresh persistence gap (still NOT implemented —
   see its own section above) if it will run unattended for longer than
   its 60-day token lifetime; X's refresh is already implemented (see
   above) and needs no further action here.

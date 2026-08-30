/**
 * X OAuth app-level configuration — deliberately separate from
 * src/social/providers/x/config.ts (which answers "can XPublisher attempt
 * a publish call right now", static-token-or-durable-credential). This
 * file answers a narrower question: "is the OAuth CONNECT flow itself
 * available at all" — i.e. is there an X_CLIENT_ID/X_CLIENT_SECRET pair to
 * drive the Authorization Code exchange with.
 *
 * DO NOT set X_CLIENT_ID/X_CLIENT_SECRET anywhere in this repo — task's own
 * "NO X credentials/tokens are currently configured in production"
 * instruction. isXAppConfigured() is deliberately false in every
 * environment today.
 *
 * Presence-only, safe to import anywhere (no "server-only") — mirrors
 * every other config.ts split in this codebase. X_CLIENT_SECRET's VALUE is
 * only ever read inside src/social/providers/x/oauth/token-exchange.ts
 * (server-only).
 */

export const X_OAUTH_SCOPES = ["tweet.read", "tweet.write", "users.read", "offline.access"] as const;

/**
 * Fixed, task-mandated value — must exactly match what is registered in
 * the X Developer Console (task's own "callback URL must remain exactly"
 * instruction). Never derived from a request header/URL (that would make
 * this an open-redirect-adjacent surface); always this one literal string,
 * used identically to build the authorize URL (oauth/authorize-url.ts) and
 * as the `redirect_uri` sent to the token endpoint (oauth/token-exchange.ts)
 * — OAuth 2.0 requires both to match exactly.
 */
export const X_OAUTH_REDIRECT_URI = "https://cheapskit.com/api/auth/x/callback";

export const X_OAUTH_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
export const X_OAUTH_TOKEN_URL = "https://api.x.com/2/oauth2/token";

/**
 * Shared between src/social/providers/x/token-provider.ts (when to
 * proactively refresh before actually publishing) and
 * src/social/providers/x/oauth/connection-status.ts (the admin UI's
 * "Refresh needed" badge) — one constant, so the badge always agrees with
 * what the token provider will actually do.
 */
export const X_OAUTH_REFRESH_BUFFER_MS = 5 * 60 * 1000;

interface XOAuthAppEnv {
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  [key: string]: string | undefined;
}

function isPresent(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** True only when BOTH X_CLIENT_ID and X_CLIENT_SECRET are set — the OAuth Connect flow needs both (client_id in the authorize URL, both in the confidential-client token exchange). */
export function isXAppConfigured(env: XOAuthAppEnv = process.env): boolean {
  return isPresent(env.X_CLIENT_ID) && isPresent(env.X_CLIENT_SECRET);
}

/** Null when unset. Safe to expose to the browser — a client_id is a public identifier in OAuth 2.0, sent as a literal authorize-URL query parameter anyway. */
export function getXClientId(env: XOAuthAppEnv = process.env): string | null {
  return isPresent(env.X_CLIENT_ID) ? (env.X_CLIENT_ID as string).trim() : null;
}

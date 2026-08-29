/**
 * X publisher configuration readiness — mirrors src/security/turnstile/config.ts's
 * own split exactly: this file checks for PRESENCE only (safe to import
 * from anywhere), never handles a secret/token VALUE (see token-provider.ts,
 * which is server-only-guarded).
 *
 * DO NOT set any of the env vars below anywhere in this repo (task's own
 * "DO NOT add credentials" / "NO X or Threads credentials are configured"
 * instruction) — isXPublisherConfigured() is deliberately false in every
 * environment today.
 *
 * -----------------------------------------------------------------------------
 * Why isXPublisherConfigured() checks X_ACCESS_TOKEN only
 * -----------------------------------------------------------------------------
 * The ONLY thing actually required to attempt POST https://api.x.com/2/tweets
 * today is a valid user-context access token in the Authorization header
 * (official X API docs — see src/social/providers/x/README.md). X_CLIENT_ID/
 * X_CLIENT_SECRET/X_REFRESH_TOKEN exist for the token-REFRESH flow, which
 * this task deliberately does not implement (see token-provider.ts's own
 * doc for why) — a deployment could therefore have a real access token
 * configured (and would work until it expires) with no refresh credentials
 * at all. "Configured" here means "can attempt a publish call right now",
 * not "can refresh forever".
 */

export interface XPublisherEnv {
  X_ACCESS_TOKEN?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  X_REFRESH_TOKEN?: string;
  [key: string]: string | undefined;
}

export function isXPublisherConfigured(env: XPublisherEnv = process.env): boolean {
  const token = env.X_ACCESS_TOKEN;

  return typeof token === "string" && token.trim().length > 0;
}

/**
 * Informational only — never gates whether XPublisher can attempt a
 * publish (see isXPublisherConfigured above). Surfaced for
 * /admin/social's readiness display and for a future refresh
 * implementation to check before attempting a refresh call.
 */
export function hasXRefreshCredentials(env: XPublisherEnv = process.env): boolean {
  return (
    typeof env.X_CLIENT_ID === "string" &&
    env.X_CLIENT_ID.trim().length > 0 &&
    typeof env.X_CLIENT_SECRET === "string" &&
    env.X_CLIENT_SECRET.trim().length > 0 &&
    typeof env.X_REFRESH_TOKEN === "string" &&
    env.X_REFRESH_TOKEN.trim().length > 0
  );
}

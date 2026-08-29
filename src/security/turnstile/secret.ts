/**
 * The Turnstile SECRET key only — deliberately its own tiny module,
 * separate from config.ts, so every OTHER Turnstile export (isTurnstileConfigured,
 * getTurnstileSiteKey) can be imported from client-reachable code paths
 * without this file's `import "server-only"` guard ever being pulled in
 * transitively. Only provider.ts (the actual siteverify caller) imports
 * this. The secret value itself is NEVER logged, NEVER returned to a
 * caller in any error message, and NEVER included in any object that
 * crosses back out of provider.ts.
 */

import "server-only";

interface TurnstileSecretEnv {
  TURNSTILE_SECRET_KEY?: string;
  [key: string]: string | undefined;
}

/** Null when unset/blank — provider.ts treats that identically to "not configured". */
export function getTurnstileSecretKey(env: TurnstileSecretEnv = process.env): string | null {
  const secret = env.TURNSTILE_SECRET_KEY;

  return typeof secret === "string" && secret.trim().length > 0 ? secret.trim() : null;
}

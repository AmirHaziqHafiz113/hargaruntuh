/**
 * The X OAuth CLIENT SECRET only — its own tiny module, separate from
 * config.ts, mirroring src/security/turnstile/secret.ts's exact split
 * rationale: every OTHER OAuth-app export (isXAppConfigured, getXClientId)
 * stays importable from anywhere without this file's `import "server-only"`
 * guard ever being pulled in transitively. Only token-exchange.ts imports
 * this. The secret value itself is never logged and never included in any
 * object that crosses back out of token-exchange.ts.
 */

import "server-only";

interface XOAuthSecretEnv {
  X_CLIENT_SECRET?: string;
  [key: string]: string | undefined;
}

/** Null when unset/blank — token-exchange.ts treats that as "OAuth app not configured", the same as a missing client id. */
export function getXClientSecret(env: XOAuthSecretEnv = process.env): string | null {
  const secret = env.X_CLIENT_SECRET;

  return typeof secret === "string" && secret.trim().length > 0 ? secret.trim() : null;
}

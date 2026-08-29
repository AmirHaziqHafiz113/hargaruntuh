/**
 * Turnstile configuration readiness + the SITE key only — mirrors
 * src/alerts/delivery-config.ts's own shape exactly (same "check for
 * PROVIDER CONFIGURATION presence, never NODE_ENV alone" reasoning). No
 * `import "server-only"` here, same as delivery-config.ts: nothing in this
 * file ever handles the SECRET value (see secret.ts for that, which IS
 * server-only-guarded), and the site key itself is not sensitive — Turnstile
 * site keys are designed to be embedded in a public page's HTML, the same
 * way `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` already is in this project.
 *
 * DO NOT set TURNSTILE_SITE_KEY/TURNSTILE_SECRET_KEY anywhere in this repo
 * (task's own "DO NOT create a real Cloudflare Turnstile site yet" / "DO
 * NOT add secrets") — isTurnstileConfigured() is deliberately false in
 * every environment today, exactly like isPriceAlertDeliveryConfigured().
 */

interface TurnstileEnv {
  TURNSTILE_SITE_KEY?: string;
  [key: string]: string | undefined;
}

export function isTurnstileConfigured(env: TurnstileEnv = process.env): boolean {
  const siteKey = env.TURNSTILE_SITE_KEY;

  return typeof siteKey === "string" && siteKey.trim().length > 0;
}

/**
 * The site key only, safe to pass to a client component as a plain prop —
 * same "server reads env, passes an explicit safe value down" pattern
 * already used for `deliveryConfigured`
 * (src/app/(public)/products/[slug]/page.tsx), not `NEXT_PUBLIC_`-prefixed
 * build-time inlining. Returns null whenever isTurnstileConfigured() would
 * be false, so a caller never needs to check both.
 */
export function getTurnstileSiteKey(env: TurnstileEnv = process.env): string | null {
  const siteKey = env.TURNSTILE_SITE_KEY;

  return typeof siteKey === "string" && siteKey.trim().length > 0 ? siteKey.trim() : null;
}

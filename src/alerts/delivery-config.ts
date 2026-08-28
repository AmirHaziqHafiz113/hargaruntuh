/**
 * The single readiness boundary the public creation flow gates on: is a
 * real outbound email provider actually configured? No real provider is
 * added by this codebase (this task explicitly forbids it) — this function
 * always returns false in every environment today, deliberately, because
 * nothing ever sets the env var it checks for.
 *
 * Checks for actual PROVIDER CONFIGURATION (an API key's presence — never
 * its value; this never reads/logs the key itself), not `NODE_ENV` alone:
 * a preview/staging deploy that genuinely has a provider configured should
 * behave identically to production, and a local dev box that does NOT have
 * one configured should see the same "coming soon" state a real production
 * visitor would, rather than the check silently disagreeing with reality
 * because it was only ever asking "am I in production?".
 *
 * `src/alerts/service.ts`'s `createOrRenewPriceAlert` calls this FIRST,
 * before any validation or database write — see this task's own "do not
 * create unusable pending alerts" requirement: an alert nobody could ever
 * confirm (because no confirmation email could ever be sent) must never be
 * written in the first place.
 */

interface PriceAlertEnv {
  PRICE_ALERT_EMAIL_PROVIDER_API_KEY?: string;
  [key: string]: string | undefined;
}

export function isPriceAlertDeliveryConfigured(env: PriceAlertEnv = process.env): boolean {
  const apiKey = env.PRICE_ALERT_EMAIL_PROVIDER_API_KEY;

  return typeof apiKey === "string" && apiKey.trim().length > 0;
}

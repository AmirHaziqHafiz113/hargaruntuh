/**
 * Shopee Affiliate Open API (Malaysia) readiness check.
 *
 * Same convention as the sibling ../../configuration.ts
 * (checkShopeeMyConfiguration) and src/alerts/delivery-config.ts
 * (isPriceAlertDeliveryConfigured): pure `process.env` PRESENCE checks
 * only, no database, no network, and never a credential VALUE — only which
 * env var NAMES are missing. None of these three variables is ever set by
 * this codebase today (Cheapskit is still waiting on Shopee's Affiliate
 * Open API approval — see the task this shipped under), so
 * `checkShopeeAffiliateOpenApiConfiguration()` always reports
 * `configured: false` in every environment right now, deliberately.
 *
 * `env` is an injectable parameter (defaulting to `process.env`) rather
 * than read directly, purely so tests can supply fake values without
 * mutating real process state — the same shape `isPriceAlertDeliveryConfigured`
 * already uses. The no-arg call shape still matches
 * `RegisteredSource.checkConfiguration` (`() => SourceConfigurationCheck`,
 * src/ingestion/registry.ts) exactly, so this is ready to wire into that
 * registry later with zero changes, though this task does not do that
 * wiring itself — see this module's own report.
 */

import type { SourceConfigurationCheck } from "../../../../registry";

const REQUIRED_ENV_VARS = [
  "SHOPEE_AFFILIATE_API_ENDPOINT",
  "SHOPEE_AFFILIATE_APP_ID",
  "SHOPEE_AFFILIATE_SECRET",
] as const;

interface ShopeeAffiliateEnv {
  SHOPEE_AFFILIATE_API_ENDPOINT?: string;
  SHOPEE_AFFILIATE_APP_ID?: string;
  SHOPEE_AFFILIATE_SECRET?: string;
  // Index signature (matching src/alerts/delivery-config.ts's identical
  // PriceAlertEnv pattern) is what makes NodeJS.ProcessEnv structurally
  // assignable here as the default parameter value below.
  [key: string]: string | undefined;
}

export function checkShopeeAffiliateOpenApiConfiguration(
  env: ShopeeAffiliateEnv = process.env
): SourceConfigurationCheck {
  const missing = REQUIRED_ENV_VARS.filter((name) => !env[name]);

  return missing.length === 0 ? { configured: true } : { configured: false, missing };
}

/** The three credential/endpoint values once all are present — never partially populated. */
export interface ShopeeAffiliateOpenApiConfig {
  endpoint: string;
  appId: string;
  secret: string;
}

/**
 * Reads the three required env vars into a config object. Throws (rather
 * than returning a config with empty-string fields) when
 * checkShopeeAffiliateOpenApiConfiguration() would report `configured:
 * false` — a caller must always check readiness first; this function
 * exists only for the caller that already has.
 */
export function loadShopeeAffiliateOpenApiConfig(
  env: ShopeeAffiliateEnv = process.env
): ShopeeAffiliateOpenApiConfig {
  const check = checkShopeeAffiliateOpenApiConfiguration(env);

  if (!check.configured) {
    throw new Error(`Shopee Affiliate Open API is not configured (missing: ${check.missing.join(", ")})`);
  }

  return {
    endpoint: env.SHOPEE_AFFILIATE_API_ENDPOINT as string,
    appId: env.SHOPEE_AFFILIATE_APP_ID as string,
    secret: env.SHOPEE_AFFILIATE_SECRET as string,
  };
}

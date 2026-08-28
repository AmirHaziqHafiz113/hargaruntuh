/**
 * Shopee MY readiness check — whether enough configuration exists to
 * actually run this source.
 *
 * Pure `process.env` presence checks only, no database, no network: mirrors
 * the same convention getSourceRunnability() already uses for its own
 * NODE_ENV check (src/ingestion/registry.ts). Never reads
 * `data_sources.configuration` (this module has no database access) and
 * never reads, logs, or returns a credential VALUE — only which env var
 * NAMES are missing.
 */

import type { SourceConfigurationCheck } from "../../registry";

/**
 * Which real Shopee MY data-acquisition method to use (see
 * ShopeeCatalogProvider in types.ts) has not been decided yet — an official
 * Shopee capability, Shopee Affiliate tooling/feed, an approved third-party
 * provider, or another compliant method are all still open (see the task
 * this shipped under). `SHOPEE_MY_PROVIDER` is a placeholder for that future
 * decision: once made, this is where the real required variable(s) —
 * credentials, endpoint, feed id, whatever that provider actually needs —
 * get added alongside it. Never a secret value itself, only ever a name
 * checked for presence.
 */
const REQUIRED_ENV_VARS = ["SHOPEE_MY_PROVIDER"] as const;

export function checkShopeeMyConfiguration(): SourceConfigurationCheck {
  const missing = REQUIRED_ENV_VARS.filter((name) => !process.env[name]);

  return missing.length === 0 ? { configured: true } : { configured: false, missing };
}

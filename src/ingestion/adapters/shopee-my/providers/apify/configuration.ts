/**
 * Apify provider configuration — pure `process.env` reads, no network.
 *
 * Never logs or returns the token anywhere except inside the
 * ApifyShopeeConfig handed to the client (which only ever places it in an
 * Authorization header, never a URL, log line, or error message).
 */

export const DEFAULT_APIFY_ACTOR_ID = "xtracto~shopee-search";
export const DEFAULT_APIFY_MAX_PRODUCTS = 10;

/**
 * Hard ceiling for this initial rollout: even if APIFY_MAX_PRODUCTS is set
 * higher, no more than this many products are ever requested/processed in one
 * run. A single scheduled invocation has a small subrequest budget (see
 * src/operations/scheduler/scheduled-invocation-budget.ts) and shopee-my is
 * not chunked, so this must stay small until chunking exists.
 */
export const APIFY_MAX_PRODUCTS_CEILING = 10;

export interface ApifyShopeeEnv {
  APIFY_API_TOKEN?: string;
  APIFY_ACTOR_ID?: string;
  APIFY_MAX_PRODUCTS?: string;
  APIFY_FETCH_DETAIL?: string;
  APIFY_SEARCH_KEYWORD?: string;
  [key: string]: string | undefined;
}

export interface ApifyShopeeConfig {
  apiToken: string;
  actorId: string;
  maxProducts: number;
  fetchDetail: boolean;
  /** Optional default search keyword; a keyword passed in the discover query wins. */
  keyword?: string;
}

function nonBlank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();

  return trimmed ? trimmed : undefined;
}

export function parseMaxProducts(raw: string | undefined): number {
  const parsed = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);

  if (!Number.isInteger(parsed) || parsed < 1) {
    return DEFAULT_APIFY_MAX_PRODUCTS;
  }

  return Math.min(parsed, APIFY_MAX_PRODUCTS_CEILING);
}

export function parseFetchDetail(raw: string | undefined): boolean {
  const normalized = raw?.trim().toLowerCase();

  return normalized === "true" || normalized === "1";
}

/** Names of required-but-missing variables only — never values. */
export function missingApifyEnvVars(env: ApifyShopeeEnv = process.env): string[] {
  return nonBlank(env.APIFY_API_TOKEN) ? [] : ["APIFY_API_TOKEN"];
}

export function loadApifyShopeeConfig(env: ApifyShopeeEnv = process.env): ApifyShopeeConfig {
  const apiToken = nonBlank(env.APIFY_API_TOKEN);

  if (!apiToken) {
    throw new Error("Apify Shopee provider is not configured (missing: APIFY_API_TOKEN)");
  }

  return {
    apiToken,
    actorId: nonBlank(env.APIFY_ACTOR_ID) ?? DEFAULT_APIFY_ACTOR_ID,
    maxProducts: parseMaxProducts(env.APIFY_MAX_PRODUCTS),
    fetchDetail: parseFetchDetail(env.APIFY_FETCH_DETAIL),
    keyword: nonBlank(env.APIFY_SEARCH_KEYWORD),
  };
}

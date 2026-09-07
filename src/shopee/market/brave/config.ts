/**
 * Brave Web Search provider configuration — mirrors
 * src/ai/deepseek/config.ts's own split exactly: presence-only, synchronous,
 * safe to import from anywhere. The application must boot fine with no
 * BRAVE_SEARCH_API_KEY set; every caller goes through getBraveSearchConfig()
 * and treats a null result as "broad discovery unavailable", never an error
 * (task: "If BRAVE_SEARCH_API_KEY is absent: do not break Shopee analysis").
 */

export interface BraveSearchEnv {
  BRAVE_SEARCH_API_KEY?: string;
  BRAVE_SEARCH_API_URL?: string;
  [key: string]: string | undefined;
}

export const DEFAULT_BRAVE_SEARCH_API_URL = "https://api.search.brave.com/res/v1/web/search";

export interface BraveSearchConfig {
  apiKey: string;
  baseUrl: string;
}

function nonBlank(value: string | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** The one "is broad discovery available at all" check — admin diagnostics use this, never reading the raw env var directly. */
export function isBraveSearchConfigured(env: BraveSearchEnv = process.env): boolean {
  return nonBlank(env.BRAVE_SEARCH_API_KEY) !== null;
}

/** Null when no API key is configured — callers must treat this as "broad discovery unavailable", never throw. */
export function getBraveSearchConfig(env: BraveSearchEnv = process.env): BraveSearchConfig | null {
  const apiKey = nonBlank(env.BRAVE_SEARCH_API_KEY);

  if (!apiKey) {
    return null;
  }

  return { apiKey, baseUrl: nonBlank(env.BRAVE_SEARCH_API_URL) ?? DEFAULT_BRAVE_SEARCH_API_URL };
}

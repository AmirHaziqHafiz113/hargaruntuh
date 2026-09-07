/**
 * Tavily Search API provider configuration — mirrors src/ai/deepseek/config.ts's
 * and the retired brave/config.ts's own split exactly: presence-only,
 * synchronous, safe to import from anywhere. The application must boot fine
 * with no TAVILY_API_KEY set; every caller goes through getTavilySearchConfig()
 * and treats a null result as "broad discovery unavailable", never an error
 * (task: "If TAVILY_API_KEY is absent: skip Tavily completely. No crash.").
 */

export interface TavilySearchEnv {
  TAVILY_API_KEY?: string;
  TAVILY_API_URL?: string;
  [key: string]: string | undefined;
}

export const DEFAULT_TAVILY_API_URL = "https://api.tavily.com/search";

export interface TavilySearchConfig {
  apiKey: string;
  baseUrl: string;
}

function nonBlank(value: string | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** The one "is broad discovery available at all" check — admin diagnostics use this, never reading the raw env var directly. */
export function isTavilySearchConfigured(env: TavilySearchEnv = process.env): boolean {
  return nonBlank(env.TAVILY_API_KEY) !== null;
}

/** Null when no API key is configured — callers must treat this as "broad discovery unavailable", never throw. */
export function getTavilySearchConfig(env: TavilySearchEnv = process.env): TavilySearchConfig | null {
  const apiKey = nonBlank(env.TAVILY_API_KEY);

  if (!apiKey) {
    return null;
  }

  return { apiKey, baseUrl: nonBlank(env.TAVILY_API_URL) ?? DEFAULT_TAVILY_API_URL };
}

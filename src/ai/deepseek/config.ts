/**
 * DeepSeek provider configuration PLAUSIBILITY — mirrors
 * src/social/providers/x/config.ts's own split exactly: presence-only,
 * synchronous, safe to import from anywhere (no DB/network access). The
 * application must boot without DEEPSEEK_API_KEY set; every caller that
 * needs the real config goes through getDeepSeekConfig() and handles a
 * null result gracefully (AI is an enhancement, never an infrastructure
 * dependency — see src/watcher/deal-judge.ts's own boundary doc for the
 * same posture this provider follows).
 */

export interface DeepSeekEnv {
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  DEEPSEEK_BASE_URL?: string;
  [key: string]: string | undefined;
}

export const DEFAULT_DEEPSEEK_MODEL = "deepseek-v4-flash";
export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";

export interface DeepSeekConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
}

function nonBlank(value: string | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** True only when a real API key is present — the one check every "is AI available" readiness surface (admin UI, Retailer Scout orchestration) should use. */
export function isDeepSeekConfigured(env: DeepSeekEnv = process.env): boolean {
  return nonBlank(env.DEEPSEEK_API_KEY) !== null;
}

/** Null when no API key is configured — callers must treat this as "AI unavailable", never throw. Model/base URL fall back to documented defaults, independently overridable without requiring an API key to be set. */
export function getDeepSeekConfig(env: DeepSeekEnv = process.env): DeepSeekConfig | null {
  const apiKey = nonBlank(env.DEEPSEEK_API_KEY);

  if (!apiKey) {
    return null;
  }

  return {
    apiKey,
    model: nonBlank(env.DEEPSEEK_MODEL) ?? DEFAULT_DEEPSEEK_MODEL,
    baseUrl: nonBlank(env.DEEPSEEK_BASE_URL) ?? DEFAULT_DEEPSEEK_BASE_URL,
  };
}

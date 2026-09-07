/**
 * Smallest reusable server-only Brave Web Search client — task Part 2.
 * DISCOVERY ONLY: returns whatever title/url/description Brave's web index
 * has, never treated as factual price evidence anywhere downstream (see
 * ../retail-url-discovery.ts's own doc). Reuses the EXISTING generic
 * fetchWithTimeout/parseJsonSafely helpers (src/social/providers/shared/
 * fetch-with-timeout.ts) — the same convention src/ai/deepseek/client.ts
 * already established for a third-party JSON HTTP API in this codebase.
 *
 * Never logs the API key or raw query/result contents — only a bounded,
 * safe-to-log status/latency/resultCount summary (task: "Log only:
 * provider=brave, status, latency, resultCount. Never query contents...
 * Never API key.").
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely } from "@/social/providers/shared/fetch-with-timeout";

import { getBraveSearchConfig, type BraveSearchEnv } from "./config";

export type BraveSearchStatus = "ok" | "not_configured" | "timeout" | "network_error" | "rate_limited" | "http_error" | "invalid_response";

export interface BraveWebResult {
  title: string;
  url: string;
  /** Discovery metadata only — task: "Search snippets are NEVER price evidence." Never parsed for a price anywhere. */
  description: string | null;
}

export interface BraveSearchResult {
  status: BraveSearchStatus;
  httpStatus?: number;
  results: BraveWebResult[];
  latencyMs: number;
}

interface BraveApiResponse {
  web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
}

function logCall(status: BraveSearchStatus, latencyMs: number, resultCount: number, httpStatus?: number): void {
  console.log("[brave-search] call", { provider: "brave", status, httpStatus, latencyMs, resultCount });
}

export interface SearchBraveWebInput {
  query: string;
  country: string;
  searchLang: string;
  count: number;
  timeoutMs: number;
  /** Injectable for tests; defaults to process.env via getBraveSearchConfig. */
  env?: BraveSearchEnv;
}

/**
 * Calls Brave's Web Search API once for one query. Never throws — every
 * failure (missing key, timeout, network error, 401/403/429/5xx, malformed
 * body) resolves to a typed, non-throwing result so callers can degrade
 * gracefully (task: "Broad discovery should fail open. Do NOT return
 * generic 500 for Shopee analysis.").
 */
export async function searchBraveWeb(input: SearchBraveWebInput): Promise<BraveSearchResult> {
  const config = getBraveSearchConfig(input.env);

  if (!config) {
    return { status: "not_configured", results: [], latencyMs: 0 };
  }

  const url = new URL(config.baseUrl);

  url.searchParams.set("q", input.query);
  url.searchParams.set("country", input.country);
  url.searchParams.set("search_lang", input.searchLang);
  url.searchParams.set("count", String(input.count));

  const startedAt = Date.now();

  const timed = await fetchWithTimeout(
    url.toString(),
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": config.apiKey,
      },
    },
    input.timeoutMs
  );

  const latencyMs = Date.now() - startedAt;

  if (timed.kind === "timeout") {
    logCall("timeout", latencyMs, 0);

    return { status: "timeout", results: [], latencyMs };
  }

  if (timed.kind === "network_error") {
    logCall("network_error", latencyMs, 0);

    return { status: "network_error", results: [], latencyMs };
  }

  const response = timed.response;

  if (response.status === 401 || response.status === 403) {
    logCall("http_error", latencyMs, 0, response.status);

    return { status: "http_error", httpStatus: response.status, results: [], latencyMs };
  }

  if (response.status === 429) {
    logCall("rate_limited", latencyMs, 0, response.status);

    return { status: "rate_limited", httpStatus: response.status, results: [], latencyMs };
  }

  if (response.status >= 500) {
    logCall("http_error", latencyMs, 0, response.status);

    return { status: "http_error", httpStatus: response.status, results: [], latencyMs };
  }

  if (!response.ok) {
    logCall("http_error", latencyMs, 0, response.status);

    return { status: "http_error", httpStatus: response.status, results: [], latencyMs };
  }

  const body = await parseJsonSafely(response);

  if (body === null || typeof body !== "object") {
    logCall("invalid_response", latencyMs, 0);

    return { status: "invalid_response", results: [], latencyMs };
  }

  const rawResults = (body as BraveApiResponse).web?.results ?? [];

  const results: BraveWebResult[] = rawResults
    .filter((entry): entry is { title: string; url: string; description?: string } => typeof entry.title === "string" && typeof entry.url === "string")
    .map((entry) => ({ title: entry.title, url: entry.url, description: typeof entry.description === "string" ? entry.description : null }));

  logCall("ok", latencyMs, results.length);

  return { status: "ok", results, latencyMs };
}

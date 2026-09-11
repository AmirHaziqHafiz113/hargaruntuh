/**
 * Smallest reusable server-only Tavily Search client — replaces the retired
 * Brave client (same role, same "DISCOVERY ONLY" posture: see
 * ../tavily-retail-url-discovery.ts's own doc). Reuses the EXISTING generic
 * fetchWithTimeout/parseJsonSafely helpers (src/social/providers/shared/
 * fetch-with-timeout.ts) — the same convention src/ai/deepseek/client.ts and
 * the retired Brave client both already established for a third-party JSON
 * HTTP API in this codebase.
 *
 * Verified against Tavily's own documented API contract
 * (https://docs.tavily.com/documentation/api-reference/endpoint/search) at
 * the time this was written:
 *   POST https://api.tavily.com/search
 *   Authorization: Bearer <TAVILY_API_KEY>
 *   Content-Type: application/json
 *   body: {query, topic, search_depth, max_results, include_answer,
 *          include_raw_content, include_images, country?}
 *   response: {results: [{title, url, content, score, ...}], ...}
 *   Documented failure codes: 400 (invalid params), 401 (missing/invalid
 *   key), 429 (rate limit), 432 (plan limit exceeded), 433 (PayGo limit
 *   exceeded), 5xx (server error) — all handled below, all fail open.
 *
 * Never logs the API key or raw query/result contents — only a bounded,
 * safe-to-log status/latency/resultCount summary (task: "Safe log only:
 * provider=tavily, status, httpStatus, latencyMs, resultCount... Never log:
 * API key, Authorization header, full request body, query text if
 * unnecessary, Tavily content/snippets, full response payload.").
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely } from "@/social/providers/shared/fetch-with-timeout";
import { recordServiceUsageEvent } from "@/lib/observability/usage-events";

import { getTavilySearchConfig, type TavilySearchEnv } from "./config";

export type TavilySearchStatus = "ok" | "not_configured" | "timeout" | "network_error" | "rate_limited" | "http_error" | "invalid_response";

export interface TavilyWebResult {
  title: string;
  url: string;
  /** Discovery metadata only — task: "Search snippets are NEVER price evidence." Never parsed for a price anywhere. Tavily calls this field `content`. */
  content: string | null;
}

export interface TavilySearchResult {
  status: TavilySearchStatus;
  httpStatus?: number;
  results: TavilyWebResult[];
  latencyMs: number;
}

interface TavilyApiResponse {
  results?: Array<{ title?: string; url?: string; content?: string }>;
}

/**
 * `operation` is hardcoded to "market_discovery" — Tavily has exactly one
 * call site in this codebase today (tavily-retail-url-discovery.ts, task
 * section 9's own "market benchmark discovery"); a second operation
 * appearing later would need a real second call site anyway, at which
 * point this can take an `operation` param — never guessed ahead of time.
 */
async function logCall(status: TavilySearchStatus, latencyMs: number, resultCount: number, httpStatus?: number): Promise<void> {
  console.log("[tavily-search] call", { provider: "tavily", status, httpStatus, latencyMs, resultCount });

  await recordServiceUsageEvent({
    service: "tavily",
    operation: "market_discovery",
    status,
    outputUnits: resultCount,
    latencyMs,
  });
}

export interface SearchTavilyWebInput {
  query: string;
  /** Tavily's own optional country-boost parameter (task section 7: "may additionally be set to Malaysia. But do NOT depend exclusively on it." — the deterministic query text always includes "Malaysia" too, independent of this). */
  country: string | null;
  maxResults: number;
  timeoutMs: number;
  /** Injectable for tests; defaults to process.env via getTavilySearchConfig. */
  env?: TavilySearchEnv;
}

/**
 * Calls Tavily's Search API once for one query, in the cheapest supported
 * mode (task section 4/3): `search_depth: "basic"`, `topic: "general"`, no
 * generated answer, no raw content, no images. Never throws — every failure
 * (missing key, timeout, network error, 400/401/429/432/433/5xx, malformed
 * body) resolves to a typed, non-throwing result so callers can degrade
 * gracefully (task: "Tavily is fail-open. Shopee analysis must not return
 * generic 500 solely because Tavily fails.").
 */
export async function searchTavilyWeb(input: SearchTavilyWebInput): Promise<TavilySearchResult> {
  const config = getTavilySearchConfig(input.env);

  if (!config) {
    return { status: "not_configured", results: [], latencyMs: 0 };
  }

  const body: Record<string, unknown> = {
    query: input.query,
    topic: "general",
    search_depth: "basic",
    max_results: input.maxResults,
    include_answer: false,
    include_raw_content: false,
    include_images: false,
  };

  if (input.country) {
    body.country = input.country;
  }

  const startedAt = Date.now();

  const timed = await fetchWithTimeout(
    config.baseUrl,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
    },
    input.timeoutMs
  );

  const latencyMs = Date.now() - startedAt;

  if (timed.kind === "timeout") {
    await logCall("timeout", latencyMs, 0);

    return { status: "timeout", results: [], latencyMs };
  }

  if (timed.kind === "network_error") {
    await logCall("network_error", latencyMs, 0);

    return { status: "network_error", results: [], latencyMs };
  }

  const response = timed.response;

  if (response.status === 429) {
    await logCall("rate_limited", latencyMs, 0, response.status);

    return { status: "rate_limited", httpStatus: response.status, results: [], latencyMs };
  }

  // 400 (invalid params), 401 (missing/invalid key), 432 (plan limit
  // exceeded), 433 (PayGo limit exceeded), and any 5xx are all treated as
  // one non-retryable http_error bucket — the distinguishing httpStatus is
  // still preserved for diagnostics, never treated as sensitive.
  if (!response.ok) {
    await logCall("http_error", latencyMs, 0, response.status);

    return { status: "http_error", httpStatus: response.status, results: [], latencyMs };
  }

  const parsedBody = await parseJsonSafely(response);

  if (parsedBody === null || typeof parsedBody !== "object") {
    await logCall("invalid_response", latencyMs, 0);

    return { status: "invalid_response", results: [], latencyMs };
  }

  const rawResults = (parsedBody as TavilyApiResponse).results ?? [];

  const results: TavilyWebResult[] = rawResults
    .filter((entry): entry is { title: string; url: string; content?: string } => typeof entry.title === "string" && typeof entry.url === "string")
    .map((entry) => ({ title: entry.title, url: entry.url, content: typeof entry.content === "string" ? entry.content : null }));

  await logCall("ok", latencyMs, results.length);

  return { status: "ok", results, latencyMs };
}

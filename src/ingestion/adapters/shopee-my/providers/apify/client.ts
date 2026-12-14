/**
 * Minimal Apify HTTP client: runs an actor synchronously and returns its
 * dataset items (POST /v2/acts/{actorId}/run-sync-get-dataset-items).
 *
 * The token is only ever sent in the Authorization header — never in a URL,
 * a log line, or an error message. `fetchImpl` is injectable so tests never
 * touch the network.
 */

import type { ApifyShopeeConfig } from "./configuration";
import { meteredFetch } from "@/lib/observability/request-meter";

export const APIFY_API_BASE_URL = "https://api.apify.com/v2";
export const DEFAULT_APIFY_TIMEOUT_MS = 90_000;

export type ApifyErrorKind = "timeout" | "network" | "http" | "invalid_response";

export class ApifyProviderError extends Error {
  readonly kind: ApifyErrorKind;
  readonly httpStatus?: number;

  constructor(kind: ApifyErrorKind, message: string, httpStatus?: number) {
    super(`Apify request failed (${kind}): ${message}`);
    this.name = "ApifyProviderError";
    this.kind = kind;
    this.httpStatus = httpStatus;
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ApifyRunInput {
  country: "my";
  mode: "keyword";
  keyword: string;
  maxProducts: number;
  fetchDetail: boolean;
}

export async function runApifyActorForItems(
  config: ApifyShopeeConfig,
  input: ApifyRunInput,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}
): Promise<unknown[]> {
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url, init) => meteredFetch(url, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_APIFY_TIMEOUT_MS;
  const url = `${APIFY_API_BASE_URL}/acts/${encodeURIComponent(config.actorId)}/run-sync-get-dataset-items`;

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;

  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiToken}` },
      body: JSON.stringify(input),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ApifyProviderError("timeout", `timed out after ${timeoutMs}ms`);
    }

    // Deliberately not echoing error.message: some runtimes include the request URL/headers.
    throw new ApifyProviderError("network", "network error");
  } finally {
    clearTimeout(timeoutHandle);
  }

  if (!response.ok) {
    throw new ApifyProviderError("http", `HTTP ${response.status}`, response.status);
  }

  let body: unknown;

  try {
    body = await response.json();
  } catch {
    throw new ApifyProviderError("invalid_response", "response was not valid JSON");
  }

  if (!Array.isArray(body)) {
    throw new ApifyProviderError("invalid_response", "expected a JSON array of dataset items");
  }

  return body;
}

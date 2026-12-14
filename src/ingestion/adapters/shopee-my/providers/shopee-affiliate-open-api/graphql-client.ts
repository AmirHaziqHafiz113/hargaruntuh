/**
 * Generic GraphQL transport boundary. Knows nothing about Shopee, nothing
 * about the Affiliate Open API's real schema, and nothing about how a
 * request gets authenticated — it only knows how to POST a GraphQL request
 * to a caller-supplied endpoint and classify what comes back. This is
 * exactly the seam the task's own layering asks for: "GraphQL transport ->
 * authentication/signing strategy -> Shopee Affiliate operations -> ...".
 * Nothing here leaks into the generic ingestion engine (src/ingestion/ingest.ts,
 * types.ts) — those files never import this module.
 *
 * `endpoint` always arrives from the caller (in practice,
 * configuration.ts's loadShopeeAffiliateOpenApiConfig(), which reads
 * SHOPEE_AFFILIATE_API_ENDPOINT) — there is no literal Shopee URL anywhere
 * in this file or its callers.
 *
 * Never throws: every outcome — network failure, timeout, a non-2xx
 * response, a malformed body, GraphQL-level `errors` — comes back as a
 * typed GraphQlClientResult. Never logs anything itself (no console.*
 * calls at all): a caller that wants to log an error decides that itself,
 * and even then GraphQlClientError never carries the request headers or
 * body, only classified metadata plus whatever error messages the SERVER
 * chose to return — never a credential.
 */

import "server-only";
import { meteredFetch } from "@/lib/observability/request-meter";

export interface GraphQlEndpointConfig {
  /** Must come from configuration (e.g. loadShopeeAffiliateOpenApiConfig) — never a literal string constant. */
  endpoint: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export interface GraphQlRequestBody {
  query: string;
  variables?: Record<string, unknown>;
  operationName?: string;
}

export type GraphQlRequestHeaders = Record<string, string>;

/**
 * Builds the request headers from the EXACT serialized body that will be
 * sent — not a body the caller reserializes independently. This matters
 * for correctness: a real signing strategy (auth.ts) computes a signature
 * over specific bytes, and if the transport serialized the body a second
 * time with different key ordering/whitespace, the signature the server
 * receives would not match what was actually signed. Passing the
 * serialized string INTO the signing step (rather than the transport
 * serializing after signing) guarantees they're the same bytes.
 */
export type BuildGraphQlHeaders = (serializedBody: string) => GraphQlRequestHeaders;

export type GraphQlErrorKind =
  | "invalid_endpoint"
  | "network"
  | "timeout"
  | "http_error"
  | "rate_limited"
  | "invalid_response"
  | "graphql_errors";

export interface GraphQlErrorDetail {
  message: string;
  path?: Array<string | number>;
  extensions?: Record<string, unknown>;
}

export interface GraphQlClientError {
  kind: GraphQlErrorKind;
  message: string;
  httpStatus?: number;
  /** Whether a caller may reasonably retry this exact request later (a fresh attempt, not necessarily immediately). */
  retryable: boolean;
  /** Present only for kind "graphql_errors" — the server's own error list, passed through as-is (never a credential, this is response data). */
  graphQlErrors?: GraphQlErrorDetail[];
}

export type GraphQlClientResult<T> = { ok: true; data: T } | { ok: false; error: GraphQlClientError };

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

/** HTTP-level retry classification: 429 (rate limit) and 5xx (server-side) are worth retrying later; other 4xx are the request's own fault and are not. */
function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function toGraphQlErrorDetail(raw: unknown): GraphQlErrorDetail {
  if (raw !== null && typeof raw === "object" && "message" in raw && typeof (raw as { message: unknown }).message === "string") {
    const candidate = raw as { message: string; path?: unknown; extensions?: unknown };

    return {
      message: candidate.message,
      path: Array.isArray(candidate.path) ? (candidate.path as Array<string | number>) : undefined,
      extensions:
        candidate.extensions !== null && typeof candidate.extensions === "object"
          ? (candidate.extensions as Record<string, unknown>)
          : undefined,
    };
  }

  return { message: "Malformed GraphQL error entry" };
}

/**
 * A GraphQL `errors` entry commonly signals throttling via a documented
 * extension code (e.g. `extensions.code === "RATE_LIMITED"`) rather than
 * (or in addition to) an HTTP 429 — different GraphQL APIs vary on this,
 * and Shopee's own convention for the Affiliate Open API is NOT confirmed
 * yet. This checks for the common `code`/`errorCode` extension shape as a
 * best-effort signal only; it is deliberately conservative (defaults to
 * "not a rate limit" rather than guessing) and must be revisited once
 * Shopee's real error-shape documentation is available.
 */
function looksLikeRateLimitError(detail: GraphQlErrorDetail): boolean {
  const code = detail.extensions?.code ?? detail.extensions?.errorCode;

  return typeof code === "string" && /rate.?limit|throttl/i.test(code);
}

/**
 * Executes ONE GraphQL request against `config.endpoint`. `buildHeaders`
 * receives the exact serialized request body and returns the headers to
 * send with it (see BuildGraphQlHeaders's own doc for why that ordering
 * matters) — this function never computes or knows about credentials
 * itself, only how to attach whatever headers it's given and interpret
 * the response.
 */
export async function executeGraphQlRequest<T>(
  config: GraphQlEndpointConfig,
  body: GraphQlRequestBody,
  buildHeaders: BuildGraphQlHeaders
): Promise<GraphQlClientResult<T>> {
  if (!config.endpoint || !isHttpUrl(config.endpoint)) {
    return {
      ok: false,
      error: { kind: "invalid_endpoint", message: "GraphQL endpoint is missing or not a valid http(s) URL", retryable: false },
    };
  }

  const serializedBody = JSON.stringify(body);
  const headers = { "content-type": "application/json", ...buildHeaders(serializedBody) };

  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;

  try {
    response = await meteredFetch(config.endpoint, {
      method: "POST",
      headers,
      body: serializedBody,
      signal: controller.signal,
    });
  } catch (error) {
    const isAbort = error instanceof Error && error.name === "AbortError";

    return isAbort
      ? { ok: false, error: { kind: "timeout", message: `GraphQL request timed out after ${timeoutMs}ms`, retryable: true } }
      : { ok: false, error: { kind: "network", message: toMessage(error), retryable: true } };
  } finally {
    clearTimeout(timeoutHandle);
  }

  if (!response.ok) {
    return {
      ok: false,
      error: {
        kind: response.status === 429 ? "rate_limited" : "http_error",
        message: `GraphQL endpoint responded with HTTP ${response.status}`,
        httpStatus: response.status,
        retryable: isRetryableHttpStatus(response.status),
      },
    };
  }

  let parsed: unknown;

  try {
    parsed = await response.json();
  } catch {
    return { ok: false, error: { kind: "invalid_response", message: "Response body was not valid JSON", retryable: false } };
  }

  if (parsed === null || typeof parsed !== "object") {
    return { ok: false, error: { kind: "invalid_response", message: "Response body was not a JSON object", retryable: false } };
  }

  const envelope = parsed as { data?: unknown; errors?: unknown };

  if (Array.isArray(envelope.errors) && envelope.errors.length > 0) {
    const graphQlErrors = envelope.errors.map(toGraphQlErrorDetail);
    const rateLimited = graphQlErrors.some(looksLikeRateLimitError);

    return {
      ok: false,
      error: {
        kind: rateLimited ? "rate_limited" : "graphql_errors",
        message: graphQlErrors.map((detail) => detail.message).join("; ") || "GraphQL endpoint returned errors",
        retryable: rateLimited,
        graphQlErrors,
      },
    };
  }

  if (envelope.data === undefined) {
    return { ok: false, error: { kind: "invalid_response", message: "Response had neither `data` nor `errors`", retryable: false } };
  }

  return { ok: true, data: envelope.data as T };
}

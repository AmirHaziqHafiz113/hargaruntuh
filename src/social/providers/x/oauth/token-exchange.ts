/**
 * The ONE place that calls POST https://api.x.com/2/oauth2/token — both for
 * the initial authorization_code exchange (callback route) and for
 * refreshing an access token (token-provider.ts's refresh orchestration).
 * Mirrors src/social/providers/x/client.ts's own "isolate provider-version
 * assumptions in one place" role for the create-post endpoint.
 *
 * -----------------------------------------------------------------------------
 * Confidential-client authentication (task section 6 — "use the
 * authentication method currently documented by X for confidential
 * clients", "do not guess undocumented auth behavior")
 * -----------------------------------------------------------------------------
 * Confirmed directly from X's official OAuth 2.0 docs (docs.x.com — the
 * documented confidential-client curl example for the refresh grant, which
 * uses the identical token endpoint and client-authentication mechanics as
 * the authorization_code grant): HTTP Basic auth, `Authorization: Basic
 * base64(client_id:client_secret)`, with `client_id` OMITTED from the
 * request body when Basic auth is used (X's own documented example omits
 * it). This codebase's X app is a confidential client (Web App / Automated
 * App / Bot, per this task's own "App type: Web App / Automated App / Bot
 * (confidential client)") — Basic auth is used unconditionally here, there
 * is no public-client code path.
 *
 * -----------------------------------------------------------------------------
 * Response field names — what is confirmed vs. inferred
 * -----------------------------------------------------------------------------
 * `access_token` (string) and `expires_in` (number) are treated as
 * REQUIRED — a response missing either is rejected as malformed
 * (isTokenSuccessBody below), never partially trusted. `refresh_token` and
 * `scope` are OPTIONAL string fields — X's docs confirm `refresh_token` is
 * only present when `offline.access` was granted, and did not surface a
 * literal example JSON response body during this task's research (the
 * fetched docs pages describe the request shape in detail but not a
 * verbatim response example). These four field names are the standard
 * OAuth 2.0 Bearer Token response fields (RFC 6749 §5.1) that every other
 * public description of X's token endpoint consistently uses — but treat
 * this as the one detail in this file inferred from OAuth 2.0 convention
 * rather than a literal X-specific example, and verify against a real
 * (sandboxed, non-production) token exchange before relying on it in
 * production.
 *
 * -----------------------------------------------------------------------------
 * Never logs
 * -----------------------------------------------------------------------------
 * X_CLIENT_SECRET, the authorization code, the code_verifier, the
 * access_token, or the refresh_token — this file's only console.error
 * calls carry a fixed string or an HTTP status code, matching
 * src/security/turnstile/provider.ts's own "log only what's safe, never
 * request/response content" convention.
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely } from "../../shared/fetch-with-timeout";
import { getXClientId, X_OAUTH_REDIRECT_URI, X_OAUTH_TOKEN_URL } from "./config";
import { getXClientSecret } from "./secret";

/** X's own documented typical response time is well under this; short enough a hung request never blocks the synchronous OAuth callback route indefinitely. */
const X_OAUTH_TOKEN_TIMEOUT_MS = 10_000;

export type XTokenExchangeFailureKind =
  | "not_configured"
  | "timeout"
  | "network_error"
  | "invalid_grant"
  | "invalid_client"
  | "rate_limited"
  | "server_error"
  | "malformed_response";

export interface XTokenExchangeSuccess {
  ok: true;
  accessToken: string;
  /** Null when the response omits it — X only returns one when `offline.access` was granted. */
  refreshToken: string | null;
  expiresInSeconds: number;
  scope: string | null;
}

export interface XTokenExchangeFailure {
  ok: false;
  kind: XTokenExchangeFailureKind;
  safeErrorSummary: string;
}

export type XTokenExchangeResult = XTokenExchangeSuccess | XTokenExchangeFailure;

interface TokenSuccessBody {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

function isTokenSuccessBody(value: unknown): value is TokenSuccessBody {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.access_token === "string" &&
    candidate.access_token.length > 0 &&
    typeof candidate.expires_in === "number" &&
    Number.isFinite(candidate.expires_in)
  );
}

/** RFC 6749 §5.2 standard OAuth 2.0 error response shape — `{"error": "invalid_grant", "error_description": "..."}`. Only `error` (a short, stable machine code) is ever used for classification; `error_description` is free text from the provider and is deliberately never forwarded to a caller/log (task's own "do not expose provider error descriptions" instruction, applied here even though that instruction was written about the browser-facing callback redirect specifically — the same caution applies to logs). */
function extractOAuthErrorCode(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const error = (body as Record<string, unknown>).error;

  return typeof error === "string" ? error : null;
}

function classifyTokenEndpointError(status: number, body: unknown): { kind: XTokenExchangeFailureKind; safeErrorSummary: string } {
  const errorCode = extractOAuthErrorCode(body);

  if (status === 429) {
    return { kind: "rate_limited", safeErrorSummary: "X OAuth token endpoint rate-limited this request." };
  }

  if (status >= 500) {
    return { kind: "server_error", safeErrorSummary: "X OAuth token endpoint returned a server error." };
  }

  if (status === 401 || errorCode === "invalid_client") {
    return { kind: "invalid_client", safeErrorSummary: "X rejected the app's client credentials." };
  }

  if (errorCode === "invalid_grant" || status === 400) {
    return { kind: "invalid_grant", safeErrorSummary: "X rejected the authorization grant (expired, already used, or mismatched)." };
  }

  return { kind: "server_error", safeErrorSummary: "X OAuth token endpoint returned an unexpected error." };
}

async function callTokenEndpoint(body: URLSearchParams): Promise<XTokenExchangeResult> {
  const clientId = getXClientId();
  const clientSecret = getXClientSecret();

  if (clientId === null || clientSecret === null) {
    return { ok: false, kind: "not_configured", safeErrorSummary: "X OAuth app is not configured." };
  }

  const basicAuth = btoa(`${clientId}:${clientSecret}`);

  const result = await fetchWithTimeout(
    X_OAUTH_TOKEN_URL,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
      },
      body: body.toString(),
    },
    X_OAUTH_TOKEN_TIMEOUT_MS
  );

  if (result.kind === "timeout") {
    return { ok: false, kind: "timeout", safeErrorSummary: "X OAuth token endpoint request timed out." };
  }

  if (result.kind === "network_error") {
    return { ok: false, kind: "network_error", safeErrorSummary: "X OAuth token endpoint request failed (network error)." };
  }

  const { response } = result;
  const responseBody = await parseJsonSafely(response);

  if (response.ok) {
    if (isTokenSuccessBody(responseBody)) {
      return {
        ok: true,
        accessToken: responseBody.access_token,
        refreshToken: typeof responseBody.refresh_token === "string" ? responseBody.refresh_token : null,
        expiresInSeconds: responseBody.expires_in,
        scope: typeof responseBody.scope === "string" ? responseBody.scope : null,
      };
    }

    console.error("[x-oauth] unexpected 2xx response shape from the X OAuth token endpoint");

    return { ok: false, kind: "malformed_response", safeErrorSummary: "X OAuth token endpoint returned an unexpected response shape." };
  }

  const classification = classifyTokenEndpointError(response.status, responseBody);

  console.error("[x-oauth] token endpoint request failed:", classification.kind, response.status);

  return { ok: false, ...classification };
}

/**
 * `code`/`codeVerifier` come from the OAuth transaction cookie — see
 * src/social/providers/x/oauth/transaction.ts. `redirect_uri` is always
 * the fixed X_OAUTH_REDIRECT_URI constant, never derived from the
 * request, matching what the authorize URL used.
 */
export async function exchangeXAuthorizationCode(code: string, codeVerifier: string): Promise<XTokenExchangeResult> {
  const body = new URLSearchParams();

  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("redirect_uri", X_OAUTH_REDIRECT_URI);
  body.set("code_verifier", codeVerifier);

  return callTokenEndpoint(body);
}

export async function refreshXAccessToken(refreshToken: string): Promise<XTokenExchangeResult> {
  const body = new URLSearchParams();

  body.set("grant_type", "refresh_token");
  body.set("refresh_token", refreshToken);

  return callTokenEndpoint(body);
}

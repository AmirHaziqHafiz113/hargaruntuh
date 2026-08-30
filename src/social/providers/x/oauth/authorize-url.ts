/**
 * Builds the X OAuth 2.0 authorize URL — the ONE place the exact query
 * parameter set/order-independent shape lives (mirrors the rest of this
 * codebase's "isolate provider-version assumptions in one place"
 * convention, e.g. src/social/providers/x/client.ts for the create-post
 * endpoint). Pure — no fetch, no cookie/session knowledge.
 */

import { X_OAUTH_AUTHORIZE_URL, X_OAUTH_REDIRECT_URI, X_OAUTH_SCOPES } from "./config";

export interface BuildXAuthorizeUrlInput {
  clientId: string;
  state: string;
  codeChallenge: string;
}

export function buildXAuthorizeUrl(input: BuildXAuthorizeUrlInput): string {
  const url = new URL(X_OAUTH_AUTHORIZE_URL);

  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", X_OAUTH_REDIRECT_URI);
  url.searchParams.set("scope", X_OAUTH_SCOPES.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");

  return url.toString();
}

/**
 * GET /api/auth/x/callback — where X redirects the admin's browser back
 * to after the consent screen. This route:
 *
 *   1. Handles provider denial (?error=access_denied) safely.
 *   2. Validates the OAuth transaction cookie (present, decryptable, not
 *      expired) — see src/social/providers/x/oauth/transaction.ts.
 *   3. Validates `state` against the transaction (constant-time-where-
 *      practical comparison).
 *   4. Consumes (clears) the transaction cookie — single-use, applies
 *      regardless of what happens next.
 *   5. Exchanges the authorization code for tokens
 *      (src/social/providers/x/oauth/token-exchange.ts).
 *   6. Encrypts and durably persists the tokens
 *      (src/social/publishing/credentials/repository.ts).
 *   7. Redirects to /admin/social with a safe, generic outcome query
 *      param — NEVER the provider's raw error_description.
 *
 * This is the only place a real X OAuth token exchange call is ever made
 * in this codebase. It is unreachable without first visiting
 * /api/admin/social/x/connect (which is itself admin-gated) — there is no
 * admin check on this route ITSELF because X, not an admin's browser
 * session, is the one redirecting here; the transaction cookie (which
 * only that earlier, admin-gated request could have set) is what proves
 * this callback belongs to a connect flow an admin actually started. A
 * request here with no valid transaction cookie is rejected before any
 * work happens — see the `!transaction.ok` branch below.
 */

import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { encryptToken } from "@/security/crypto/token-cipher";
import { upsertSocialProviderCredential } from "@/social/publishing/credentials/repository";
import { exchangeXAuthorizationCode } from "@/social/providers/x/oauth/token-exchange";
import {
  decodeXOAuthTransaction,
  timingSafeEqualString,
  X_OAUTH_TRANSACTION_COOKIE_NAME,
  X_OAUTH_TRANSACTION_COOKIE_PATH,
} from "@/social/providers/x/oauth/transaction";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const searchParams = request.nextUrl.searchParams;

  function redirectToSocialAdmin(query: string): NextResponse {
    return NextResponse.redirect(new URL(`/admin/social?x=${query}`, request.url));
  }

  function clearTransactionCookie(): void {
    // Same path the cookie was scoped to on write (connect/route.ts) —
    // maxAge: 0 expires it immediately.
    cookieStore.set(X_OAUTH_TRANSACTION_COOKIE_NAME, "", { path: X_OAUTH_TRANSACTION_COOKIE_PATH, maxAge: 0 });
  }

  // Provider denial: X sends ?error=access_denied (and similar) when the
  // admin declines consent. Never forward `error_description` (X's own
  // free-text detail) to the browser — only this fixed, generic outcome.
  if (searchParams.get("error") !== null) {
    clearTransactionCookie();

    return redirectToSocialAdmin("denied");
  }

  const transactionCookieValue = cookieStore.get(X_OAUTH_TRANSACTION_COOKIE_NAME)?.value;
  const transaction = await decodeXOAuthTransaction(transactionCookieValue);

  if (!transaction.ok) {
    clearTransactionCookie();

    return redirectToSocialAdmin(transaction.reason === "expired" ? "expired" : "error");
  }

  // The transaction is single-use: cleared here, unconditionally, before
  // any further work — even an unexpected failure below can never leave
  // it valid for a second (replayed) callback request.
  clearTransactionCookie();

  const state = searchParams.get("state");
  const code = searchParams.get("code");

  if (state === null || code === null || !timingSafeEqualString(state, transaction.state)) {
    return redirectToSocialAdmin("error");
  }

  const exchangeResult = await exchangeXAuthorizationCode(code, transaction.codeVerifier);

  if (!exchangeResult.ok) {
    return redirectToSocialAdmin("error");
  }

  const encryptedAccessToken = await encryptToken(exchangeResult.accessToken);

  if (encryptedAccessToken === null) {
    console.error("[x-oauth-callback] token encryption unavailable — cannot persist the newly obtained access token");

    return redirectToSocialAdmin("error");
  }

  const encryptedRefreshToken =
    exchangeResult.refreshToken !== null ? await encryptToken(exchangeResult.refreshToken) : null;

  const now = new Date();
  const accessTokenExpiresAt = new Date(now.getTime() + exchangeResult.expiresInSeconds * 1000).toISOString();

  const persistOutcome = await upsertSocialProviderCredential({
    provider: "x",
    encryptedAccessToken,
    encryptedRefreshToken,
    accessTokenExpiresAt,
    grantedScopes: exchangeResult.scope,
    // Account verification (task section 12) is a deliberate, separate,
    // NOT-called-during-this-task step — see
    // src/social/providers/x/oauth/account-lookup.ts's own doc for why.
    providerAccountId: null,
    providerAccountName: null,
    now,
  });

  if (persistOutcome === "error") {
    return redirectToSocialAdmin("error");
  }

  return redirectToSocialAdmin("connected");
}

/**
 * GET /api/admin/social/x/connect — the ONLY entry point into the X OAuth
 * Connect flow. Admin-only (requireAdmin()), starts a fresh Authorization
 * Code + PKCE transaction, and redirects the browser straight to X's
 * consent screen.
 *
 * This route NEVER talks to X itself — it only builds a URL and redirects
 * to it. The actual token exchange happens entirely in
 * src/app/api/auth/x/callback/route.ts, after X redirects back.
 *
 * All own-logic redirects use NextResponse.redirect() (a plain returned
 * Response) rather than next/navigation's redirect() (which throws) —
 * consistent with src/app/api/auth/x/callback/route.ts, and testable the
 * same way every other Route Handler in this codebase already is (call
 * GET() directly, assert on the returned Response). requireAdmin() is the
 * one exception: it is this codebase's own established auth gate and
 * already relies on next/navigation's redirect() internally — reused
 * as-is, not reimplemented.
 */

import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { isSocialTokenEncryptionConfigured } from "@/security/crypto/config";
import { requireAdmin } from "@/lib/auth/admin";
import { buildXAuthorizeUrl } from "@/social/providers/x/oauth/authorize-url";
import { getXClientId, isXAppConfigured } from "@/social/providers/x/oauth/config";
import { deriveCodeChallengeS256, generateCodeVerifier, generateState } from "@/social/providers/x/oauth/pkce";
import {
  encodeXOAuthTransaction,
  X_OAUTH_TRANSACTION_COOKIE_NAME,
  xOAuthTransactionCookieOptions,
} from "@/social/providers/x/oauth/transaction";

/** Always runs at request time — never statically cached (a cached redirect would reuse a stale, already-consumed transaction). */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  await requireAdmin();

  function redirectToSocialAdmin(query: string): NextResponse {
    return NextResponse.redirect(new URL(`/admin/social?x=${query}`, request.url));
  }

  // Both gates from task section 13 apply here too, not just to the admin
  // UI's Connect button visibility — a direct hit on this URL (bypassing
  // the UI) must fail the same safe way if either prerequisite is
  // missing, rather than proceeding with a broken/unencryptable
  // transaction.
  if (!isXAppConfigured() || !isSocialTokenEncryptionConfigured()) {
    return redirectToSocialAdmin("not_configured");
  }

  const clientId = getXClientId();

  // isXAppConfigured() above already confirmed this is non-null — checked
  // again only to satisfy TypeScript's control-flow narrowing.
  if (clientId === null) {
    return redirectToSocialAdmin("not_configured");
  }

  const state = generateState();
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await deriveCodeChallengeS256(codeVerifier);

  const transactionCookieValue = await encodeXOAuthTransaction({ state, codeVerifier });

  if (transactionCookieValue === null) {
    return redirectToSocialAdmin("error");
  }

  const cookieStore = await cookies();

  cookieStore.set(X_OAUTH_TRANSACTION_COOKIE_NAME, transactionCookieValue, xOAuthTransactionCookieOptions());

  return NextResponse.redirect(buildXAuthorizeUrl({ clientId, state, codeChallenge }));
}

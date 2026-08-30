/**
 * OPTIONAL account-identity lookup (task section 12) — `GET /2/users/me`,
 * X's documented authenticated-user endpoint, returning `{data: {id, name,
 * username}}` (the same `{data: {...}}` envelope
 * src/social/providers/x/client.ts already relies on for the create-post
 * endpoint).
 *
 * -----------------------------------------------------------------------------
 * NOT CALLED ANYWHERE IN THIS TASK — read before wiring this in
 * -----------------------------------------------------------------------------
 * Neither src/app/api/auth/x/callback/route.ts nor anything else in this
 * codebase calls fetchAuthenticatedXUser() today. The task this file was
 * built for is explicit: "Do NOT make a real call during this task," and
 * calling this from the callback route would add one extra live X API
 * call (and its own dollar-per-call cost — see docs/social-publishing-setup.md's
 * pricing note) to every single connect, purely to populate two optional,
 * display-only DB columns (provider_account_id/provider_account_name —
 * both nullable, both never read by any publish-time code path). That
 * tradeoff belongs to a deliberate, separate follow-up decision, not a
 * default this task makes silently.
 *
 * If a future change decides to wire this in, the natural call site is
 * src/app/api/auth/x/callback/route.ts, immediately after a successful
 * exchangeXAuthorizationCode() and before upsertSocialProviderCredential()
 * — best-effort (never let a lookup failure fail the whole connect; store
 * null/null and move on, since the connection itself is already valid
 * without it).
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely } from "../../shared/fetch-with-timeout";

const X_USERS_ME_URL = "https://api.x.com/2/users/me";
const X_USERS_ME_TIMEOUT_MS = 10_000;

export interface XAuthenticatedUser {
  id: string;
  username: string;
  name: string;
}

export type XAccountLookupResult = { ok: true; user: XAuthenticatedUser } | { ok: false };

interface UsersMeSuccessBody {
  data: { id: string; username: string; name: string };
}

function isUsersMeSuccessBody(value: unknown): value is UsersMeSuccessBody {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const data = (value as { data?: unknown }).data;

  if (typeof data !== "object" || data === null) {
    return false;
  }

  const candidate = data as Record<string, unknown>;

  return typeof candidate.id === "string" && typeof candidate.username === "string" && typeof candidate.name === "string";
}

/** Never logs the access token; never returns anything beyond {id, username, name} — no email, no other profile field is requested or read. */
export async function fetchAuthenticatedXUser(accessToken: string): Promise<XAccountLookupResult> {
  const result = await fetchWithTimeout(
    X_USERS_ME_URL,
    { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } },
    X_USERS_ME_TIMEOUT_MS
  );

  if (result.kind !== "response" || !result.response.ok) {
    return { ok: false };
  }

  const body = await parseJsonSafely(result.response);

  if (!isUsersMeSuccessBody(body)) {
    return { ok: false };
  }

  return { ok: true, user: { id: body.data.id, username: body.data.username, name: body.data.name } };
}

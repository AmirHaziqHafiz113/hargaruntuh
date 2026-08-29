/**
 * Focused HTTP client for the Threads container/publish flow — the ONE
 * place Threads' exact host/version/endpoints live (task's own "isolate
 * any provider-version assumptions in one place" instruction). Nothing
 * above this file (publisher.ts) knows the URLs, the request encoding, or
 * how Threads' Graph-API-shaped error responses look.
 *
 * -----------------------------------------------------------------------------
 * Two-step flow (official Meta for Developers Threads API docs — see
 * docs/social-publishing-setup.md for the confirmed request/response
 * shapes)
 * -----------------------------------------------------------------------------
 *   1. POST https://graph.threads.net/v1.0/{threads-user-id}/threads
 *      (media_type=TEXT, text, access_token) -> { "id": "<container_id>" }
 *   2. POST https://graph.threads.net/v1.0/{threads-user-id}/threads_publish
 *      (creation_id, access_token) -> { "id": "<published_post_id>" }
 *
 * Both requests send their parameters as an `application/x-www-form-urlencoded`
 * BODY (matching the official docs' own curl examples, which use `-d`) —
 * never a query string (keeps the access token out of URLs that might be
 * logged by an intermediary) and never an Authorization header (Threads'
 * documented convention is the `access_token` request parameter, unlike
 * X's Bearer header).
 *
 * -----------------------------------------------------------------------------
 * Partial failure — container created, publish fails (task section 11)
 * -----------------------------------------------------------------------------
 * publishThreadsPost() below NEVER reports success unless BOTH steps
 * succeed — a container-creation success followed by a publish failure
 * returns a FAILURE PublishResult (classified from the publish step's own
 * error), never a false "published". The created-but-unpublished
 * container itself is simply abandoned: this codebase does not persist
 * `container_id` anywhere (no new column — see this task's own "no DB
 * migration required unless genuinely necessary", and there is nowhere
 * documented as safe/necessary to put it), so a LATER retry (a fresh
 * processOneCandidate() call, possibly minutes or hours later per
 * src/social/publishing/retry-policy.ts's backoff) has no way to know that
 * container ever existed and always creates a brand-new one via step 1
 * again. Official Threads docs do not document a guaranteed reuse window
 * for an existing container id, so this design does not attempt reuse
 * rather than guessing at unconfirmed behavior — exactly the task's own
 * "if reliable reuse cannot be guaranteed with current database state,
 * don't pretend it is solved" instruction. The abandoned container is
 * otherwise inert (never published, never visible anywhere) and requires
 * no cleanup.
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely } from "../shared/fetch-with-timeout";
import { mapThreadsHttpErrorToPublishFailure, type ThreadsErrorMappingResult } from "./error-mapping";

const THREADS_API_HOST = "https://graph.threads.net/v1.0";

/** Threads' own container-creation step can involve provider-side media processing even for TEXT; generous enough for a slow-but-healthy call, short enough a hung request never blocks the outbox's per-tick time budget. */
const THREADS_REQUEST_TIMEOUT_MS = 10_000;

export type ThreadsStepResult = { ok: true; id: string } | ({ ok: false } & ThreadsErrorMappingResult);

interface ThreadsIdResponse {
  id: string;
}

function isThreadsIdResponse(value: unknown): value is ThreadsIdResponse {
  return typeof value === "object" && value !== null && typeof (value as { id?: unknown }).id === "string";
}

async function postForm(url: string, params: URLSearchParams): Promise<ThreadsStepResult> {
  const result = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    },
    THREADS_REQUEST_TIMEOUT_MS
  );

  if (result.kind === "timeout") {
    return { ok: false, providerErrorCode: "timeout", retryable: true, safeErrorSummary: "Threads API request timed out." };
  }

  if (result.kind === "network_error") {
    return {
      ok: false,
      providerErrorCode: "network_error",
      retryable: true,
      safeErrorSummary: "Threads API request failed (network error).",
    };
  }

  const { response } = result;
  const body = await parseJsonSafely(response);

  if (response.ok) {
    if (isThreadsIdResponse(body)) {
      return { ok: true, id: body.id };
    }

    console.error("[threads-publisher] unexpected 2xx response shape from Threads API");

    return {
      ok: false,
      providerErrorCode: "server_error",
      retryable: true,
      safeErrorSummary: "Threads API returned an unexpected response shape.",
    };
  }

  return { ok: false, ...mapThreadsHttpErrorToPublishFailure(response.status, body) };
}

/** Step 1 — media_type=TEXT only (task's own "TEXT ONLY... do NOT add carousel/video/image support in this task" instruction). */
export async function createThreadsContainer(userId: string, accessToken: string, text: string): Promise<ThreadsStepResult> {
  const params = new URLSearchParams();

  params.set("media_type", "TEXT");
  params.set("text", text);
  params.set("access_token", accessToken);

  return postForm(`${THREADS_API_HOST}/${encodeURIComponent(userId)}/threads`, params);
}

/** Step 2 — publishes a container id created via createThreadsContainer(). */
export async function publishThreadsContainer(userId: string, accessToken: string, containerId: string): Promise<ThreadsStepResult> {
  const params = new URLSearchParams();

  params.set("creation_id", containerId);
  params.set("access_token", accessToken);

  return postForm(`${THREADS_API_HOST}/${encodeURIComponent(userId)}/threads_publish`, params);
}

export type ThreadsPublishFlowResult = { ok: true; id: string } | ({ ok: false } & ThreadsErrorMappingResult);

/**
 * The full two-step flow. `text` must already be fully formatted/length-bounded
 * by the caller (src/social/caption.ts already produces a Threads-length-safe
 * caption before this is ever called).
 */
export async function publishThreadsPost(userId: string, accessToken: string, text: string): Promise<ThreadsPublishFlowResult> {
  const container = await createThreadsContainer(userId, accessToken, text);

  if (!container.ok) {
    return container;
  }

  const published = await publishThreadsContainer(userId, accessToken, container.id);

  if (!published.ok) {
    // Container created, publish failed — see this file's own module doc
    // on why the container is simply abandoned rather than reused.
    return published;
  }

  return { ok: true, id: published.id };
}

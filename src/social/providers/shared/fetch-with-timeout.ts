/**
 * Generic, provider-agnostic fetch-with-timeout — no X/Threads-specific
 * knowledge at all, shared purely to avoid duplicating the same
 * AbortController mechanics in both providers' clients. Mirrors
 * src/security/turnstile/provider.ts's own timeout pattern exactly (the
 * one other place in this codebase already does this correctly).
 */

import { meteredFetch } from "@/lib/observability/request-meter";


export type TimedFetchResult =
  | { kind: "response"; response: Response }
  | { kind: "timeout" }
  | { kind: "network_error" };

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<TimedFetchResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await meteredFetch(url, { ...init, signal: controller.signal });

    return { kind: "response", response };
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === "AbortError";

    return isTimeout ? { kind: "timeout" } : { kind: "network_error" };
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Never throws — malformed/non-JSON bodies resolve to null rather than propagating a parse error to the caller. */
export async function parseJsonSafely(response: Response): Promise<unknown | null> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Truncates a string that will be embedded in a safe error summary — defends against an unexpectedly large provider response inflating a stored summary (social_posts.last_error has its own DB-level cap, but this keeps it small well before that). */
export function truncateForSummary(value: string, maxLength = 200): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

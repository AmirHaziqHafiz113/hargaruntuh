/**
 * Threads publisher configuration readiness — same presence-only /
 * secret-value split as src/social/providers/x/config.ts (which itself
 * mirrors src/security/turnstile/{config,secret}.ts). This file never
 * handles the actual THREADS_ACCESS_TOKEN value (see token-provider.ts).
 *
 * DO NOT set THREADS_USER_ID/THREADS_ACCESS_TOKEN anywhere in this repo
 * (task's own "DO NOT add credentials" instruction) —
 * isThreadsPublisherConfigured() is deliberately false in every
 * environment today.
 *
 * Both THREADS_USER_ID and THREADS_ACCESS_TOKEN are required to attempt a
 * publish: the container-creation call is scoped to
 * `/{threads-user-id}/threads` (official Threads API docs — see
 * docs/social-publishing-setup.md), so a token alone is not enough without
 * knowing which Threads user id to publish as.
 */

export interface ThreadsPublisherEnv {
  THREADS_USER_ID?: string;
  THREADS_ACCESS_TOKEN?: string;
  [key: string]: string | undefined;
}

export function isThreadsPublisherConfigured(env: ThreadsPublisherEnv = process.env): boolean {
  return isPresent(env.THREADS_USER_ID) && isPresent(env.THREADS_ACCESS_TOKEN);
}

function isPresent(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/** Safe to expose (an account identifier, not a secret) — /admin/social's readiness display and a future health check may want it. Null whenever unconfigured. */
export function getThreadsUserId(env: ThreadsPublisherEnv = process.env): string | null {
  return isPresent(env.THREADS_USER_ID) ? (env.THREADS_USER_ID as string).trim() : null;
}

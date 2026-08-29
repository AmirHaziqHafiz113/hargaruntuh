/**
 * The one PublicActionRateLimiter implementation this task ships — a
 * plain, fixed-window counter held in a JS Map. Deterministic given an
 * explicit `now`, so it is fully unit-testable with no fake timers, no
 * clock mocking, and no real I/O of any kind.
 *
 * NOT production-ready on Cloudflare Workers (isProductionReady() always
 * returns false, honestly) — every Worker isolate has its own memory, so a
 * limit here is only ever enforced PER ISOLATE, not globally across
 * Cheapskit's actual distributed edge deployment. It is exactly right for
 * unit tests and local `next dev`/`vinext dev`, and is still a legitimate,
 * safe DEFAULT for production: every call site that uses it treats a
 * limiter as defense-in-depth, never the sole protection for an action
 * (see each policy's own doc in policies.ts), so under-enforcing at scale
 * degrades gracefully rather than becoming a security hole.
 *
 * A real production implementation (Cloudflare's Rate Limiting binding, a
 * KV namespace, or a Durable Object) is intentionally NOT built here — the
 * task's own "do not invent a Cloudflare implementation if the exact
 * runtime API is not already available/verified in this project" applies:
 * no such binding is configured in wrangler.jsonc today. Swapping one in
 * later is a one-class change at whichever call site constructs a limiter
 * (mirrors src/alerts/notification.ts's DevNotificationSender -> real
 * provider swap-in story).
 */

import type { PublicActionRateLimiter, RateLimitCheckInput, RateLimitPolicy } from "./rate-limiter";
import type { PublicActionCheckResult } from "./types";

interface WindowState {
  count: number;
  windowStartMs: number;
}

export class InMemoryRateLimiter implements PublicActionRateLimiter {
  private readonly windows = new Map<string, WindowState>();

  async checkAndConsume(input: RateLimitCheckInput, policy: RateLimitPolicy): Promise<PublicActionCheckResult> {
    const nowMs = (input.now ?? new Date()).getTime();
    const key = `${input.action}:${input.identifier}`;
    const existing = this.windows.get(key);

    if (existing === undefined || nowMs - existing.windowStartMs >= policy.windowMs) {
      // Fresh window — this request is always the first count in it.
      this.windows.set(key, { count: 1, windowStartMs: nowMs });

      return { allowed: true };
    }

    if (existing.count >= policy.limit) {
      return { allowed: false, reason: "rate_limited" };
    }

    existing.count += 1;

    return { allowed: true };
  }

  isProductionReady(): boolean {
    return false;
  }

  /** Test-only escape hatch — never called by production code. */
  _clearForTests(): void {
    this.windows.clear();
  }
}

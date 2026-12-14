/**
 * Per-invocation EXTERNAL subrequest meter for Cloudflare Workers Free
 * (hard limit: 50 external subrequests per invocation).
 *
 * Why a real meter instead of arithmetic: the Apify Run Now path crosses many
 * modules (admin auth, ingestion, Supabase repositories, Tavily, retailer
 * fetches, DeepSeek, the usage ledger). Hand-maintained cost tables drift. This
 * counts the actual outbound requests Cloudflare counts and enforces a hard cap.
 *
 * WHERE it counts — one canonical function, injected explicitly
 *   `meteredFetch` is a drop-in `fetch` that counts the request against the
 *   current invocation's meter and then delegates to `globalThis.fetch` AT CALL
 *   TIME. It is passed explicitly to every server-side outbound call site: the
 *   Supabase clients (`global.fetch`), the Apify client, the shared
 *   fetchWithTimeout used by DeepSeek/Tavily/social providers, the retailer
 *   fetcher (safeFetchText, one counted call per redirect hop) and the Shopee
 *   link resolver. A test (no-unmetered-fetch.test.ts) fails if a server call
 *   site is added that does not use it.
 *
 * WHY NOT patch `globalThis.fetch` (the first design, which failed in
 * production with `request_meter_blind`): vinext's fetch-cache module captures
 * `originalFetch = globalThis.fetch` when it is EVALUATED and later installs its
 * own `globalThis.fetch` that calls that captured original. Our wrapper — which
 * was installed in the Worker entry body, after every static import had already
 * been evaluated — was therefore either never in the chain or replaced from it,
 * so nothing was counted. Anything that depends on the ORDER in which a global
 * is patched is fragile in a bundled Worker; explicit injection is not.
 *
 * Scope and enforcement
 *   - `runWithRequestMeter(limit, fn)` opens an AsyncLocalStorage scope (one per
 *     invocation; concurrent invocations never share a count). Every
 *     meteredFetch inside it is COUNTED. The scope is not ENFORCED until a flow
 *     that needs the envelope calls `meter.arm()` (the Apify Shopee adapter does,
 *     at the start of its load): from then on the call that would exceed `limit`
 *     is REFUSED (throws SubrequestBudgetExceededError, never sent) and optional
 *     work is gated. A scope that is never armed (any other source) behaves
 *     exactly as it did before the meter existed. Outside a scope meteredFetch
 *     is a plain pass-through, so cron/local/public requests are unaffected.
 *   - Optional work (identity AI, market evidence, a DeepSeek retry) asks
 *     `canSpendOptional(cost)` first: true only if, after spending `cost`, the
 *     capacity reserved for MANDATORY work (`mandatoryReserve`, set by each phase
 *     of the flow) is intact. Mandatory work is never gated — it is protected by
 *     being reserved.
 *   - Blindness is detected from REQUESTS THE RUN ALREADY NEEDS (no extra probe
 *     request): `assertObserving(supabaseHost)` when arming (admin auth and the
 *     source lookups must already have been seen) and `assertObserved(apifyHost)`
 *     after the Apify call. If a required request happened and was not counted,
 *     the run fails closed with RequestMeterBlindError.
 *
 * Redirects: callers that follow redirects use `redirect: "manual"` and re-issue
 * the request themselves (safeFetchText), so each hop is its own counted call.
 * A fetch that followed a redirect internally would be invisible here — none of
 * the call sites above do.
 */

import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

/** Cloudflare Workers Free: external subrequests per invocation. */
export const FREE_PLAN_EXTERNAL_SUBREQUEST_LIMIT = 50;

/** The envelope the Apify Run Now path is held to: leaves 8 below the hard limit. */
export const FREE_PLAN_ENVELOPE = 42;

/**
 * External requests made in the SAME invocation before any scope can open: the
 * edge proxy's `supabase.auth.getUser()` (src/proxy.ts) = 1, plus 1 for a possible
 * token-refresh round trip. Reserved up front by the scope's limit.
 */
export const PRE_SCOPE_RESERVED_REQUESTS = 2;

/** Thrown when a REQUIRED outbound request was made but the meter did not see it. Failing loudly beats silently running unmetered. */
export class RequestMeterBlindError extends Error {
  constructor(detail = "no outbound requests have been counted") {
    super(`request_meter_blind: the invocation request meter is not observing this runtime's fetches (${detail}) — refusing to run under the Workers Free envelope unmetered`);
    this.name = "RequestMeterBlindError";
  }
}

export class SubrequestBudgetExceededError extends Error {
  constructor(limit: number) {
    super(`subrequest_budget_exceeded: refused an outbound request — this invocation's ${limit}-request envelope is used up`);
    this.name = "SubrequestBudgetExceededError";
  }
}

export interface InvocationRequestMeter {
  readonly limit: number;
  /** True once a flow has opted in to enforcement (hard cap + optional-work gating). */
  readonly armed: boolean;
  /** Start enforcing the limit for the rest of this scope. Idempotent. */
  arm(): void;
  /** Hostnames of every request counted so far in this scope. */
  readonly hostsSeen: ReadonlySet<string>;
  /**
   * Proves the meter is seeing the fetches a flow ALREADY made: something has been
   * counted, and (when given) a request to `expectedHost` — e.g. the Supabase
   * REST/auth host the admin check and source lookups just used. Throws
   * RequestMeterBlindError otherwise, rather than letting every gate fail open.
   */
  assertObserving(expectedHost?: string): void;
  /** After a request the flow REQUIRED to `host` (e.g. the Apify call): it must have been counted, else RequestMeterBlindError. */
  assertObserved(host: string): void;
  /** Outbound requests actually attempted so far in this scope. */
  readonly count: number;
  readonly remaining: number;
  /** Capacity that must stay available for work that is REQUIRED after the current phase. */
  readonly mandatoryReserve: number;
  setMandatoryReserve(requests: number): void;
  /** True iff `cost` more requests still leave the mandatory reserve intact. Pure check — nothing is spent. */
  canSpendOptional(cost: number): boolean;
  /**
   * Like canSpendOptional, but also enforces a per-kind call cap (e.g. at most N
   * identity-AI calls per invocation). Records the call when it returns true.
   */
  tryOptionalCall(kind: string, cost: number, maxCalls: number): boolean;
  readonly optionalCalls: Readonly<Record<string, number>>;
}

class Meter implements InvocationRequestMeter {
  count = 0;
  armed = false;
  mandatoryReserve = 0;
  readonly optionalCalls: Record<string, number> = {};

  constructor(readonly limit: number) {}

  get remaining(): number {
    return Math.max(0, this.limit - this.count);
  }

  arm(): void {
    this.armed = true;
  }

  readonly hostsSeen = new Set<string>();

  assertObserving(expectedHost?: string): void {
    if (this.count === 0) {
      throw new RequestMeterBlindError();
    }

    if (expectedHost !== undefined && !this.hostsSeen.has(expectedHost)) {
      throw new RequestMeterBlindError(`a required request to ${expectedHost} was not counted`);
    }
  }

  assertObserved(host: string): void {
    if (!this.hostsSeen.has(host)) {
      throw new RequestMeterBlindError(`the required request to ${host} was not counted`);
    }
  }

  setMandatoryReserve(requests: number): void {
    this.mandatoryReserve = Math.max(0, requests);
  }

  canSpendOptional(cost: number): boolean {
    // Not armed: this invocation is not under the envelope, so nothing is gated.
    return !this.armed || this.count + cost + this.mandatoryReserve <= this.limit;
  }

  tryOptionalCall(kind: string, cost: number, maxCalls: number): boolean {
    if (!this.armed) {
      return true;
    }

    if ((this.optionalCalls[kind] ?? 0) >= maxCalls || !this.canSpendOptional(cost)) {
      return false;
    }

    this.optionalCalls[kind] = (this.optionalCalls[kind] ?? 0) + 1;

    return true;
  }
}

const storage = new AsyncLocalStorage<Meter>();

export function getRequestMeter(): InvocationRequestMeter | null {
  return storage.getStore() ?? null;
}

/** Opens a metered scope. Every fetch inside `fn` (including async continuations) counts against `limit`. */
export function runWithRequestMeter<T>(limit: number, fn: (meter: InvocationRequestMeter) => Promise<T>): Promise<T> {
  const meter = new Meter(limit);

  return storage.run(meter, () => fn(meter));
}

function hostOf(input: RequestInfo | URL): string | null {
  try {
    if (typeof input === "string") return new URL(input).host;
    if (input instanceof URL) return input.host;

    return new URL(input.url).host;
  } catch {
    return null;
  }
}

/**
 * The canonical counted `fetch`. Counts one outbound request against the current
 * invocation's meter (refusing it if the armed limit is reached), then delegates
 * to `globalThis.fetch` resolved AT CALL TIME — so it works with whatever the
 * runtime (vinext's fetch cache, a test stub) has installed, regardless of
 * module evaluation order.
 */
export const meteredFetch: typeof fetch = function meteredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const meter = storage.getStore();

  if (meter) {
    // Record the host first: even a REFUSED request proves the meter is attached to this call site.
    const host = hostOf(input);

    if (host) {
      meter.hostsSeen.add(host);
    }

    if (meter.armed && meter.count >= meter.limit) {
      return Promise.reject(new SubrequestBudgetExceededError(meter.limit));
    }

    meter.count += 1;
  }

  return globalThis.fetch(input, init);
};

/**
 * The scope for an ADMIN-triggered run on Workers Free: the 42-request envelope
 * minus what the same invocation spends before any scope can open (the edge
 * proxy's auth check). requireAdmin()'s own lookups happen inside the scope and
 * are counted for real.
 */
export function runWithFreePlanEnvelope<T>(fn: (meter: InvocationRequestMeter) => Promise<T>): Promise<T> {
  return runWithRequestMeter(FREE_PLAN_ENVELOPE - PRE_SCOPE_RESERVED_REQUESTS, fn);
}

/**
 * The scope for a CRON-triggered invocation on Workers Free: the same 42-request envelope, but with no
 * pre-scope overhead (a scheduled event has no edge proxy and no requireAdmin()). Everything the tick
 * spends — recovery, candidate load, claim, the source run itself — is counted for real inside it.
 * Enforcement is still opt-in: nothing is refused until a flow arms the meter.
 */
export function runWithScheduledEnvelope<T>(fn: (meter: InvocationRequestMeter) => Promise<T>): Promise<T> {
  return runWithRequestMeter(FREE_PLAN_ENVELOPE, fn);
}

/** The ambient meter, but only when a flow has armed it — what every gating site wants. */
export function getEnforcingRequestMeter(): InvocationRequestMeter | null {
  const meter = getRequestMeter();

  return meter?.armed ? meter : null;
}

/** The Supabase host this deployment talks to (from NEXT_PUBLIC_SUPABASE_URL), or undefined if unset/invalid. */
export function configuredSupabaseHost(env: Record<string, string | undefined> = process.env): string | undefined {
  try {
    return env.NEXT_PUBLIC_SUPABASE_URL ? new URL(env.NEXT_PUBLIC_SUPABASE_URL).host : undefined;
  } catch {
    return undefined;
  }
}

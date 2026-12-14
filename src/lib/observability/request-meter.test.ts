import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FREE_PLAN_ENVELOPE,
  FREE_PLAN_EXTERNAL_SUBREQUEST_LIMIT,
  getEnforcingRequestMeter,
  getRequestMeter,
  meteredFetch,
  RequestMeterBlindError,
  PRE_SCOPE_RESERVED_REQUESTS,
  runWithFreePlanEnvelope,
  runWithRequestMeter,
  SubrequestBudgetExceededError,
} from "./request-meter";

let underlying: ReturnType<typeof vi.fn<(input?: RequestInfo | URL, init?: RequestInit) => Promise<Response>>>;

beforeEach(() => {
  underlying = vi.fn(async (_input?: RequestInfo | URL, _init?: RequestInit) => new Response("ok"));
  vi.stubGlobal("fetch", underlying);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Free-plan envelope numbers", () => {
  it("leaves at least 8 below Cloudflare's 50, and the in-scope limit is the envelope minus the pre-scope reserve", () => {
    expect(FREE_PLAN_EXTERNAL_SUBREQUEST_LIMIT).toBe(50);
    expect(FREE_PLAN_EXTERNAL_SUBREQUEST_LIMIT - FREE_PLAN_ENVELOPE).toBeGreaterThanOrEqual(8);
    expect(FREE_PLAN_ENVELOPE).toBeLessThanOrEqual(42);
  });

  it("runWithFreePlanEnvelope opens a scope of (envelope - pre-scope reserve)", async () => {
    await runWithFreePlanEnvelope(async (meter) => {
      expect(meter.limit).toBe(FREE_PLAN_ENVELOPE - PRE_SCOPE_RESERVED_REQUESTS);
      expect(meter.armed).toBe(false);
    });
  });
});

describe("meteredFetch / counting", () => {
  it("is a plain pass-through outside any scope (nothing counted, nothing refused)", async () => {
    await meteredFetch("https://a.example/x");

    expect(underlying).toHaveBeenCalledTimes(1);
    expect(getRequestMeter()).toBeNull();
  });

  it("does NOT touch globalThis.fetch (no patching, so no dependence on who patches the global, or when)", () => {
    expect(globalThis.fetch).toBe(underlying);
  });

  it("delegates to whatever globalThis.fetch is AT CALL TIME — a runtime that swaps the global after clients were built is still counted", async () => {
    const vinextStyle = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => underlying(input, init));

    await runWithRequestMeter(10, async (meter) => {
      const clientHeldFetch = meteredFetch; // what a Supabase client captured at construction

      vi.stubGlobal("fetch", vinextStyle); // the runtime re-patches the global afterwards
      await clientHeldFetch("https://a.example/1");

      expect(meter.count).toBe(1);
    });

    expect(vinextStyle).toHaveBeenCalledTimes(1);
  });

  it("counts every outbound call inside a scope, including across awaits and Promise.all", async () => {
    await runWithRequestMeter(10, async (meter) => {
      await meteredFetch("https://a.example/1");
      await Promise.all([meteredFetch("https://a.example/2"), meteredFetch("https://a.example/3")]);
      await new Promise((resolve) => setTimeout(resolve, 1));
      await meteredFetch("https://a.example/4");

      expect(meter.count).toBe(4);
      expect(getRequestMeter()).toBe(meter);
    });
  });

  it("records the hosts it has seen", async () => {
    await runWithRequestMeter(10, async (meter) => {
      await meteredFetch("https://x.supabase.co/rest/v1/t");
      await meteredFetch(new URL("https://api.apify.com/v2/acts"));
      await meteredFetch(new Request("https://api.tavily.com/search"));

      expect([...meter.hostsSeen].sort()).toEqual(["api.apify.com", "api.tavily.com", "x.supabase.co"]);
    });
  });

  it("scopes are isolated from each other (concurrent invocations never share a count)", async () => {
    const counts = await Promise.all([
      runWithRequestMeter(10, async (meter) => {
        await meteredFetch("https://a.example/1");
        await new Promise((resolve) => setTimeout(resolve, 2));
        await meteredFetch("https://a.example/2");

        return meter.count;
      }),
      runWithRequestMeter(10, async (meter) => {
        await meteredFetch("https://b.example/1");

        return meter.count;
      }),
    ]);

    expect(counts).toEqual([2, 1]);
  });
});

describe("blindness probes use requests the run already made", () => {
  it("assertObserving throws while nothing has been counted, and passes once a request to the expected host was counted", async () => {
    await runWithRequestMeter(10, async (meter) => {
      expect(() => meter.assertObserving()).toThrow(RequestMeterBlindError);

      await meteredFetch("https://other.example/1");

      expect(() => meter.assertObserving()).not.toThrow();
      expect(() => meter.assertObserving("x.supabase.co")).toThrow(RequestMeterBlindError);

      await meteredFetch("https://x.supabase.co/auth/v1/user");

      expect(() => meter.assertObserving("x.supabase.co")).not.toThrow();
    });
  });

  it("assertObserved(host) fails closed when a REQUIRED request to that host was never counted", async () => {
    await runWithRequestMeter(10, async (meter) => {
      await meteredFetch("https://x.supabase.co/rest/v1/t");

      expect(() => meter.assertObserved("api.apify.com")).toThrow(/request_meter_blind/);

      await meteredFetch("https://api.apify.com/v2/acts/x");

      expect(() => meter.assertObserved("api.apify.com")).not.toThrow();
    });
  });

  it("a REFUSED request still proves attachment (its host is recorded)", async () => {
    await runWithRequestMeter(1, async (meter) => {
      meter.arm();
      await meteredFetch("https://a.example/1");
      await expect(meteredFetch("https://api.apify.com/v2/x")).rejects.toBeInstanceOf(SubrequestBudgetExceededError);

      expect(meter.hostsSeen.has("api.apify.com")).toBe(true);
      expect(meter.count).toBe(1);
    });
  });
});

describe("enforcement is opt-in (arm)", () => {
  it("an UNARMED scope counts but never refuses, so other sources behave exactly as before", async () => {
    await runWithRequestMeter(2, async (meter) => {
      for (let i = 0; i < 5; i += 1) await meteredFetch("https://a.example/x");

      expect(meter.count).toBe(5);
      expect(getEnforcingRequestMeter()).toBeNull();
      expect(meter.canSpendOptional(100)).toBe(true);
      expect(meter.tryOptionalCall("anything", 100, 1)).toBe(true);
    });

    expect(underlying).toHaveBeenCalledTimes(5);
  });

  it("an ARMED scope REFUSES the call that would exceed the limit — it is never sent", async () => {
    await runWithRequestMeter(3, async (meter) => {
      meter.arm();

      await meteredFetch("https://a.example/1");
      await meteredFetch("https://a.example/2");
      await meteredFetch("https://a.example/3");

      await expect(meteredFetch("https://a.example/4")).rejects.toBeInstanceOf(SubrequestBudgetExceededError);
      await expect(meteredFetch("https://a.example/5")).rejects.toThrow(/subrequest_budget_exceeded/);

      expect(meter.count).toBe(3);
      expect(getEnforcingRequestMeter()).toBe(meter);
    });

    expect(underlying).toHaveBeenCalledTimes(3);
  });
});

describe("optional-work gating keeps the mandatory reserve intact", () => {
  it("canSpendOptional(cost) is true only while count + cost + reserve <= limit", async () => {
    await runWithRequestMeter(10, async (meter) => {
      meter.arm();
      meter.setMandatoryReserve(4);
      await meteredFetch("https://a.example/1");
      await meteredFetch("https://a.example/2");

      expect(meter.canSpendOptional(4)).toBe(true); // 2 + 4 + 4 = 10
      expect(meter.canSpendOptional(5)).toBe(false);

      meter.setMandatoryReserve(0);

      expect(meter.canSpendOptional(8)).toBe(true);
    });
  });

  it("canSpendOptional is a pure check: it spends nothing", async () => {
    await runWithRequestMeter(10, async (meter) => {
      meter.arm();
      meter.canSpendOptional(3);

      expect(meter.count).toBe(0);
    });
  });

  it("tryOptionalCall enforces a per-kind call cap on top of the capacity check", async () => {
    await runWithRequestMeter(100, async (meter) => {
      meter.arm();

      expect(meter.tryOptionalCall("identity_ai", 2, 2)).toBe(true);
      expect(meter.tryOptionalCall("identity_ai", 2, 2)).toBe(true);
      expect(meter.tryOptionalCall("identity_ai", 2, 2)).toBe(false);
      expect(meter.tryOptionalCall("other", 2, 2)).toBe(true);
      expect(meter.optionalCalls).toEqual({ identity_ai: 2, other: 1 });
    });
  });

  it("a refused optional call does not consume its kind's cap", async () => {
    await runWithRequestMeter(5, async (meter) => {
      meter.arm();
      meter.setMandatoryReserve(5);

      expect(meter.tryOptionalCall("identity_ai", 2, 2)).toBe(false);
      expect(meter.optionalCalls.identity_ai ?? 0).toBe(0);
    });
  });
});

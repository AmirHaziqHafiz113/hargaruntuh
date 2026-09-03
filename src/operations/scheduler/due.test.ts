import { afterEach, describe, expect, it, vi } from "vitest";

import { LOCAL_FIXTURE_SOURCE_SLUG } from "@/ingestion/adapters/local-fixture-adapter";

import { isSourceDueToRun, type ScheduledSourceEligibilityInput } from "./due";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

afterEach(() => {
  vi.stubEnv("NODE_ENV", ORIGINAL_NODE_ENV ?? "test");
});

const NOW = new Date("2026-08-27T10:00:00.000Z");

/**
 * Today's real registry has exactly one entry (local-fixture), which is
 * deliberately never schedulable — so every test below that exercises an
 * "otherwise eligible" source injects this fake capability instead of
 * relying on the real registry. Tests that specifically exercise
 * scheduling-capability rejection (unregistered slug, local-fixture) use
 * the real, non-injected default instead — see below.
 */
const ALWAYS_SCHEDULABLE = () => ({ schedulable: true });
const NEVER_SCHEDULABLE = () => ({ schedulable: false });

function baseInput(overrides: Partial<ScheduledSourceEligibilityInput> = {}): ScheduledSourceEligibilityInput {
  return {
    isActive: true,
    slug: "fake-schedulable-source",
    sourceType: "api",
    scheduleEnabled: true,
    scheduleIntervalMinutes: 60,
    nextRunAt: "2026-08-27T09:00:00.000Z",
    ...overrides,
  };
}

describe("isSourceDueToRun", () => {
  it("a disabled source is never due, even if everything else lines up", () => {
    expect(isSourceDueToRun(baseInput({ scheduleEnabled: false }), NOW, ALWAYS_SCHEDULABLE)).toBe(false);
  });

  it("an inactive source is never due", () => {
    expect(isSourceDueToRun(baseInput({ isActive: false }), NOW, ALWAYS_SCHEDULABLE)).toBe(false);
  });

  it("a source whose next_run_at is in the future is not due", () => {
    expect(
      isSourceDueToRun(baseInput({ nextRunAt: "2026-08-27T11:00:00.000Z" }), NOW, ALWAYS_SCHEDULABLE)
    ).toBe(false);
  });

  it("a source whose next_run_at has arrived is due", () => {
    expect(
      isSourceDueToRun(baseInput({ nextRunAt: "2026-08-27T10:00:00.000Z" }), NOW, ALWAYS_SCHEDULABLE)
    ).toBe(true);
  });

  it("a null interval is never due", () => {
    expect(isSourceDueToRun(baseInput({ scheduleIntervalMinutes: null }), NOW, ALWAYS_SCHEDULABLE)).toBe(false);
  });

  it("an interval below the enforced minimum is never due", () => {
    expect(isSourceDueToRun(baseInput({ scheduleIntervalMinutes: 5 }), NOW, ALWAYS_SCHEDULABLE)).toBe(false);
  });

  it("a null next_run_at is never due", () => {
    expect(isSourceDueToRun(baseInput({ nextRunAt: null }), NOW, ALWAYS_SCHEDULABLE)).toBe(false);
  });

  it("a source the registry reports as not schedulable is never due, even if everything else lines up", () => {
    expect(isSourceDueToRun(baseInput(), NOW, NEVER_SCHEDULABLE)).toBe(false);
  });

  it("an otherwise-eligible, schedulable source is due", () => {
    expect(isSourceDueToRun(baseInput(), NOW, ALWAYS_SCHEDULABLE)).toBe(true);
  });

  it("a web-crawl source is NEVER due through this path, even with schedule_enabled=true and an otherwise-eligible schedule — the AI Scout + deal watcher is its only automatic path", () => {
    expect(isSourceDueToRun(baseInput({ sourceType: "web-crawl" }), NOW, ALWAYS_SCHEDULABLE)).toBe(false);
  });

  it("a web-crawl source is never due regardless of registry capability (the sourceType guard runs before the registry check)", () => {
    expect(isSourceDueToRun(baseInput({ sourceType: "web-crawl" }), NOW, NEVER_SCHEDULABLE)).toBe(false);
  });

  // Real-registry checks below — no injected capability function, so these
  // exercise getSourceSchedulingCapability for real.

  it("an unregistered slug is never due, regardless of every other field", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(isSourceDueToRun(baseInput({ slug: "shopee-affiliate-feed" }), NOW)).toBe(false);
  });

  it("local-fixture is never due in development, even though it is runnable there — scheduling and manual runnability are different questions", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(isSourceDueToRun(baseInput({ slug: LOCAL_FIXTURE_SOURCE_SLUG }), NOW)).toBe(false);
  });

  it("local-fixture is never due in production either", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(isSourceDueToRun(baseInput({ slug: LOCAL_FIXTURE_SOURCE_SLUG }), NOW)).toBe(false);
  });
});

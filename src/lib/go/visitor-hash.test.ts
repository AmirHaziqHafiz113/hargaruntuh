import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_SECRET = process.env.VISITOR_HASH_SECRET;

/**
 * `computeVisitorHash` reads `process.env.VISITOR_HASH_SECRET` once, at
 * module load time — so exercising both "configured" and "missing" cases
 * requires resetting the module registry and re-importing after setting
 * (or deleting) the env var, rather than mutating it after the module has
 * already loaded.
 */
async function loadWithSecret(secret: string | undefined) {
  vi.resetModules();

  if (secret === undefined) {
    delete process.env.VISITOR_HASH_SECRET;
  } else {
    process.env.VISITOR_HASH_SECRET = secret;
  }

  return import("./visitor-hash");
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) {
    delete process.env.VISITOR_HASH_SECRET;
  } else {
    process.env.VISITOR_HASH_SECRET = ORIGINAL_SECRET;
  }
});

describe("computeVisitorHash — VISITOR_HASH_SECRET", () => {
  it("returns null when VISITOR_HASH_SECRET is not configured — no hardcoded fallback secret", async () => {
    const { computeVisitorHash } = await loadWithSecret(undefined);

    const hash = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T10:00:00.000Z"));

    expect(hash).toBeNull();
  });

  it("never throws when the secret is missing — the /go redirect must continue regardless", async () => {
    const { computeVisitorHash } = await loadWithSecret(undefined);

    await expect(computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test")).resolves.toBeNull();
  });

  it("D/E: with a configured secret, returns a stable, non-reversible hash for the same IP/UA within the same day", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");
    const now = new Date("2026-09-09T10:00:00.000Z");

    const hash = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", now);

    expect(hash).not.toBeNull();
    expect(hash).not.toContain("203.0.113.42");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);

    const hashAgain = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", now);

    expect(hashAgain).toBe(hash);
  });

  it("a different configured secret produces a different hash for the exact same IP/UA/day", async () => {
    const { computeVisitorHash: computeWithA } = await loadWithSecret("secret-a");
    const a = await computeWithA("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T10:00:00.000Z"));

    const { computeVisitorHash: computeWithB } = await loadWithSecret("secret-b");
    const b = await computeWithB("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T10:00:00.000Z"));

    expect(a).not.toBe(b);
  });
});

describe("computeVisitorHash — Malaysia Time daily rotation boundary", () => {
  it("F: rotates at Malaysia midnight (UTC+8), not UTC midnight — two instants in the same UTC day but different MYT days produce different hashes", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");

    // 2026-09-09T17:00:00Z is 2026-09-10T01:00 MYT (already the next MYT day),
    // while 2026-09-09T10:00:00Z is 2026-09-09T18:00 MYT — same UTC calendar
    // day (2026-09-09), but two DIFFERENT Malaysia Time calendar days.
    const beforeMytMidnight = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T10:00:00.000Z"));
    const afterMytMidnight = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T17:00:00.000Z"));

    expect(beforeMytMidnight).not.toBe(afterMytMidnight);
  });

  it("F: does NOT rotate at UTC midnight when it isn't also Malaysia midnight — same MYT day, different UTC calendar days, same hash", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");

    // 2026-09-09T20:00:00Z (2026-09-10T04:00 MYT) and 2026-09-10T00:30:00Z
    // (2026-09-10T08:30 MYT) straddle UTC midnight into 2026-09-10, but
    // both are still 2026-09-10 in Malaysia Time — same MYT day, same hash.
    const before = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T20:00:00.000Z"));
    const afterUtcMidnight = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-10T00:30:00.000Z"));

    expect(before).toBe(afterUtcMidnight);
  });

  it("rotates across a genuine Malaysia-Time day boundary", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");

    // 2026-09-09T15:59:59Z is 2026-09-09T23:59:59 MYT; 2026-09-09T16:00:00Z
    // is exactly 2026-09-10T00:00:00 MYT — the real MYT midnight instant.
    const justBefore = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T15:59:59.000Z"));
    const justAfter = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", new Date("2026-09-09T16:00:00.000Z"));

    expect(justBefore).not.toBe(justAfter);
  });
});

describe("computeVisitorHash — other behavior (unaffected by this fix)", () => {
  it("a different IP produces a different hash on the same day", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");
    const now = new Date("2026-09-09T10:00:00.000Z");

    const a = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", now);
    const b = await computeVisitorHash("203.0.113.99", "Mozilla/5.0 Test", now);

    expect(a).not.toBe(b);
  });

  it("a different user agent produces a different hash for the same IP/day", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");
    const now = new Date("2026-09-09T10:00:00.000Z");

    const a = await computeVisitorHash("203.0.113.42", "Mozilla/5.0 Test", now);
    const b = await computeVisitorHash("203.0.113.42", "curl/8.0", now);

    expect(a).not.toBe(b);
  });

  it("returns null when the IP is unavailable — never guessed, never blocks the caller", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");

    expect(await computeVisitorHash(null, "Mozilla/5.0 Test")).toBeNull();
    expect(await computeVisitorHash("", "Mozilla/5.0 Test")).toBeNull();
    expect(await computeVisitorHash("   ", "Mozilla/5.0 Test")).toBeNull();
  });

  it("still returns a hash when the user agent is missing — IP alone plus the daily salt is enough input", async () => {
    const { computeVisitorHash } = await loadWithSecret("test-secret");

    const hash = await computeVisitorHash("203.0.113.42", null);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("redirect behavior is unaffected: computeVisitorHash never throws regardless of secret state", async () => {
    const { computeVisitorHash: withSecret } = await loadWithSecret("test-secret");
    const { computeVisitorHash: withoutSecret } = await loadWithSecret(undefined);

    await expect(withSecret("203.0.113.42", "Mozilla/5.0 Test")).resolves.not.toBeNull();
    await expect(withoutSecret("203.0.113.42", "Mozilla/5.0 Test")).resolves.toBeNull();
  });
});

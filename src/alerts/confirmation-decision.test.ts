import { describe, expect, it } from "vitest";

import {
  isTokenConfirmable,
  isUnsubscribeTokenValid,
  shouldTransitionToUnsubscribed,
  type ConfirmableRowInput,
} from "./confirmation-decision";

const NOW = new Date("2026-08-27T00:00:00.000Z");
const VALID_HASH = "a".repeat(64);

function row(overrides: Partial<ConfirmableRowInput> = {}): ConfirmableRowInput {
  return {
    status: "pending_confirmation",
    storedTokenHash: VALID_HASH,
    suppliedTokenHash: VALID_HASH,
    expiresAt: "2026-08-28T00:00:00.000Z",
    ...overrides,
  };
}

describe("isTokenConfirmable — explicit confirmation succeeds", () => {
  it("is confirmable when pending, hash matches, and not expired", () => {
    expect(isTokenConfirmable(row(), NOW)).toBe(true);
  });
});

describe("isTokenConfirmable — GET/presentation validation vs. mutation (checkConfirmationToken and confirmPriceAlert share this exact predicate)", () => {
  it("agrees regardless of how many times it is called with the same unmutated row — a GET prefetch changes nothing about the outcome", () => {
    const input = row();

    expect(isTokenConfirmable(input, NOW)).toBe(true);
    expect(isTokenConfirmable(input, NOW)).toBe(true);
    expect(isTokenConfirmable(input, NOW)).toBe(true);
  });
});

describe("isTokenConfirmable — second confirmation cannot perform another state change", () => {
  it("is not confirmable once the stored hash has been nulled out (the real effect of a successful confirmPriceAlert)", () => {
    // This is exactly the row shape confirmPriceAlert leaves behind after a
    // successful confirmation: confirmation_token_hash -> null.
    expect(isTokenConfirmable(row({ storedTokenHash: null }), NOW)).toBe(false);
  });

  it("is not confirmable once status has already moved to active", () => {
    expect(isTokenConfirmable(row({ status: "active" }), NOW)).toBe(false);
  });
});

describe("isTokenConfirmable — expired token cannot confirm", () => {
  it("is not confirmable once the expiry instant has passed", () => {
    expect(isTokenConfirmable(row({ expiresAt: "2026-08-26T00:00:00.000Z" }), NOW)).toBe(false);
  });

  it("is not confirmable exactly at the expiry instant", () => {
    expect(isTokenConfirmable(row({ expiresAt: NOW.toISOString() }), NOW)).toBe(false);
  });
});

describe("isTokenConfirmable — malformed/mismatched token gets a generic (false) result", () => {
  it("rejects a supplied hash that does not match the stored one", () => {
    expect(isTokenConfirmable(row({ suppliedTokenHash: "b".repeat(64) }), NOW)).toBe(false);
  });

  it("rejects every non-pending_confirmation status, not just active", () => {
    for (const status of ["triggered", "paused", "unsubscribed"] as const) {
      expect(isTokenConfirmable(row({ status }), NOW)).toBe(false);
    }
  });
});

describe("isUnsubscribeTokenValid", () => {
  it("accepts a matching stored hash", () => {
    expect(isUnsubscribeTokenValid(VALID_HASH, VALID_HASH)).toBe(true);
  });

  it("rejects a null stored hash — malformed token reveals nothing", () => {
    expect(isUnsubscribeTokenValid(null, VALID_HASH)).toBe(false);
  });

  it("rejects a mismatched hash", () => {
    expect(isUnsubscribeTokenValid(VALID_HASH, "b".repeat(64))).toBe(false);
  });
});

describe("shouldTransitionToUnsubscribed — repeated unsubscribe is safe", () => {
  it("transitions every non-terminal status", () => {
    for (const status of ["pending_confirmation", "active", "paused", "triggered"] as const) {
      expect(shouldTransitionToUnsubscribed(status)).toBe(true);
    }
  });

  it("does not re-transition an already-unsubscribed alert (idempotent no-op, not an error)", () => {
    expect(shouldTransitionToUnsubscribed("unsubscribed")).toBe(false);
  });
});

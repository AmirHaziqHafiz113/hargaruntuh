import { describe, expect, it } from "vitest";

import { decideAlertCreationAction } from "./creation-decision";

describe("decideAlertCreationAction — duplicate request / idempotency behavior", () => {
  it("inserts a fresh row when nothing exists yet", () => {
    expect(decideAlertCreationAction(null)).toEqual({ mode: "insert" });
  });

  it("renews (resends confirmation) for an existing pending_confirmation row — never a second row", () => {
    expect(decideAlertCreationAction("pending_confirmation")).toEqual({ mode: "renew" });
  });

  it("renews (resubscribes) for an existing unsubscribed row — a deliberate resubscribe is allowed", () => {
    expect(decideAlertCreationAction("unsubscribed")).toEqual({ mode: "renew" });
  });

  it("reuses without touching an active row — a working subscription is left alone", () => {
    expect(decideAlertCreationAction("active")).toEqual({ mode: "reuse-active" });
  });

  it("reuses without touching a paused row", () => {
    expect(decideAlertCreationAction("paused")).toEqual({ mode: "reuse-active" });
  });

  it("reuses without touching a triggered (one-shot, already met) row", () => {
    expect(decideAlertCreationAction("triggered")).toEqual({ mode: "reuse-active" });
  });
});

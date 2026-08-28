import { describe, expect, it } from "vitest";

import { decideSocialCandidateAction, type ExistingCandidateSummary } from "./candidate-decision";

function candidate(overrides: Partial<ExistingCandidateSummary> = {}): ExistingCandidateSummary {
  return { id: "post-1", status: "pending_review", contentVersion: 1, ...overrides };
}

describe("decideSocialCandidateAction — no existing candidates (active deal candidate creation)", () => {
  it("creates version 1 when nothing exists yet", () => {
    expect(decideSocialCandidateAction([], false)).toEqual({ mode: "create", nextVersion: 1 });
  });
});

describe("decideSocialCandidateAction — duplicate/idempotency behavior", () => {
  it("reuses an existing active (pending_review) candidate rather than creating a duplicate", () => {
    const existing = [candidate({ status: "pending_review" })];

    expect(decideSocialCandidateAction(existing, false)).toEqual({
      mode: "reuse",
      candidate: existing[0],
    });
  });

  it("treats every non-terminal status as active: draft, approved, scheduled, publishing, published", () => {
    for (const status of ["draft", "approved", "scheduled", "publishing", "published"]) {
      const existing = [candidate({ status })];

      expect(decideSocialCandidateAction(existing, false)).toEqual({ mode: "reuse", candidate: existing[0] });
    }
  });

  it("does NOT treat a rejected or cancelled candidate as blocking — creates a fresh one instead", () => {
    expect(decideSocialCandidateAction([candidate({ status: "rejected", contentVersion: 1 })], false)).toEqual({
      mode: "create",
      nextVersion: 2,
    });
    expect(decideSocialCandidateAction([candidate({ status: "cancelled", contentVersion: 1 })], false)).toEqual({
      mode: "create",
      nextVersion: 2,
    });
  });

  it("picks the newest content_version to reuse when multiple rows exist (should not normally happen, but never crashes)", () => {
    const existing = [
      candidate({ id: "old", status: "rejected", contentVersion: 1 }),
      candidate({ id: "new", status: "approved", contentVersion: 2 }),
    ];

    const result = decideSocialCandidateAction(existing, false);

    expect(result).toEqual({ mode: "reuse", candidate: existing[1] });
  });
});

describe("decideSocialCandidateAction — intentional repost via forceRegenerate", () => {
  it("creates a new version even when an active candidate exists, when forceRegenerate is true", () => {
    const existing = [candidate({ status: "published", contentVersion: 1 })];

    expect(decideSocialCandidateAction(existing, true)).toEqual({ mode: "create", nextVersion: 2 });
  });

  it("computes nextVersion as one past the highest existing version, not just existing.length + 1", () => {
    const existing = [candidate({ contentVersion: 1 }), candidate({ contentVersion: 5 })];

    expect(decideSocialCandidateAction(existing, true)).toEqual({ mode: "create", nextVersion: 6 });
  });
});

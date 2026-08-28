import { describe, expect, it } from "vitest";

import {
  getAvailableSocialActions,
  isCaptionEditable,
  isSocialActionAllowed,
  nextStatusForAction,
} from "./lifecycle";

describe("getAvailableSocialActions", () => {
  it("draft: submit-for-review, cancel", () => {
    expect(getAvailableSocialActions("draft")).toEqual(["submit-for-review", "cancel"]);
  });

  it("pending_review: return-to-draft, approve, reject, cancel", () => {
    expect(getAvailableSocialActions("pending_review")).toEqual([
      "return-to-draft",
      "approve",
      "reject",
      "cancel",
    ]);
  });

  it("approved: return-to-review, schedule, cancel", () => {
    expect(getAvailableSocialActions("approved")).toEqual(["return-to-review", "schedule", "cancel"]);
  });

  it("scheduled: schedule (reschedule), cancel-schedule, cancel", () => {
    expect(getAvailableSocialActions("scheduled")).toEqual(["schedule", "cancel-schedule", "cancel"]);
  });

  it("failed: retry only", () => {
    expect(getAvailableSocialActions("failed")).toEqual(["retry"]);
  });

  it("terminal states with no further admin action: published, rejected, cancelled", () => {
    expect(getAvailableSocialActions("published")).toEqual([]);
    expect(getAvailableSocialActions("rejected")).toEqual([]);
    expect(getAvailableSocialActions("cancelled")).toEqual([]);
  });

  it("publishing (a publisher-only in-flight state): no admin action", () => {
    expect(getAvailableSocialActions("publishing")).toEqual([]);
  });
});

describe("isSocialActionAllowed — legal transitions", () => {
  it("allows approve from pending_review", () => {
    expect(isSocialActionAllowed("pending_review", "approve")).toBe(true);
  });

  it("allows schedule from approved", () => {
    expect(isSocialActionAllowed("approved", "schedule")).toBe(true);
  });

  it("allows schedule again from scheduled (reschedule)", () => {
    expect(isSocialActionAllowed("scheduled", "schedule")).toBe(true);
  });

  it("allows cancel from draft, pending_review, approved, and scheduled", () => {
    expect(isSocialActionAllowed("draft", "cancel")).toBe(true);
    expect(isSocialActionAllowed("pending_review", "cancel")).toBe(true);
    expect(isSocialActionAllowed("approved", "cancel")).toBe(true);
    expect(isSocialActionAllowed("scheduled", "cancel")).toBe(true);
  });
});

describe("isSocialActionAllowed — illegal transitions", () => {
  it("rejects approve from draft (must go through pending_review first)", () => {
    expect(isSocialActionAllowed("draft", "approve")).toBe(false);
  });

  it("rejects schedule from pending_review or draft (must be approved first)", () => {
    expect(isSocialActionAllowed("pending_review", "schedule")).toBe(false);
    expect(isSocialActionAllowed("draft", "schedule")).toBe(false);
  });

  it("rejects cancel-schedule from anything but scheduled", () => {
    expect(isSocialActionAllowed("approved", "cancel-schedule")).toBe(false);
  });

  it("rejects any action on a published post", () => {
    for (const action of ["approve", "reject", "schedule", "cancel", "retry"] as const) {
      expect(isSocialActionAllowed("published", action)).toBe(false);
    }
  });

  it("rejects retry from anything but failed", () => {
    expect(isSocialActionAllowed("draft", "retry")).toBe(false);
    expect(isSocialActionAllowed("cancelled", "retry")).toBe(false);
  });
});

describe("nextStatusForAction", () => {
  it("maps each action to its destination status", () => {
    expect(nextStatusForAction("submit-for-review")).toBe("pending_review");
    expect(nextStatusForAction("approve")).toBe("approved");
    expect(nextStatusForAction("reject")).toBe("rejected");
    expect(nextStatusForAction("schedule")).toBe("scheduled");
    expect(nextStatusForAction("cancel-schedule")).toBe("approved");
    expect(nextStatusForAction("cancel")).toBe("cancelled");
    expect(nextStatusForAction("retry")).toBe("draft");
  });
});

describe("isCaptionEditable", () => {
  it("editable in draft and pending_review", () => {
    expect(isCaptionEditable("draft")).toBe(true);
    expect(isCaptionEditable("pending_review")).toBe(true);
  });

  it("locked everywhere else", () => {
    expect(isCaptionEditable("approved")).toBe(false);
    expect(isCaptionEditable("scheduled")).toBe(false);
    expect(isCaptionEditable("published")).toBe(false);
    expect(isCaptionEditable("rejected")).toBe(false);
    expect(isCaptionEditable("cancelled")).toBe(false);
    expect(isCaptionEditable("failed")).toBe(false);
  });
});

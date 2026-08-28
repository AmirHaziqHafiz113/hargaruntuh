import { describe, expect, it } from "vitest";

import {
  getAvailableAdminAlertActions,
  isAdminAlertActionAllowed,
  isConfirmable,
  isUnsubscribable,
  nextStatusForAdminAlertAction,
} from "./lifecycle";

describe("getAvailableAdminAlertActions", () => {
  it("pending_confirmation: unsubscribe only", () => {
    expect(getAvailableAdminAlertActions("pending_confirmation")).toEqual(["unsubscribe"]);
  });

  it("active: pause, unsubscribe", () => {
    expect(getAvailableAdminAlertActions("active")).toEqual(["pause", "unsubscribe"]);
  });

  it("paused: resume, unsubscribe", () => {
    expect(getAvailableAdminAlertActions("paused")).toEqual(["resume", "unsubscribe"]);
  });

  it("triggered: unsubscribe only — no resume, a one-shot goal already met", () => {
    expect(getAvailableAdminAlertActions("triggered")).toEqual(["unsubscribe"]);
  });

  it("unsubscribed: no further admin action", () => {
    expect(getAvailableAdminAlertActions("unsubscribed")).toEqual([]);
  });
});

describe("isAdminAlertActionAllowed — legal transitions", () => {
  it("allows pause from active", () => {
    expect(isAdminAlertActionAllowed("active", "pause")).toBe(true);
  });

  it("allows resume from paused", () => {
    expect(isAdminAlertActionAllowed("paused", "resume")).toBe(true);
  });

  it("allows unsubscribe from any non-terminal status", () => {
    for (const status of ["pending_confirmation", "active", "paused", "triggered"] as const) {
      expect(isAdminAlertActionAllowed(status, "unsubscribe")).toBe(true);
    }
  });
});

describe("isAdminAlertActionAllowed — illegal transitions", () => {
  it("rejects pause from anything but active", () => {
    expect(isAdminAlertActionAllowed("paused", "pause")).toBe(false);
    expect(isAdminAlertActionAllowed("pending_confirmation", "pause")).toBe(false);
  });

  it("rejects resume from anything but paused", () => {
    expect(isAdminAlertActionAllowed("active", "resume")).toBe(false);
  });

  it("rejects any action once unsubscribed", () => {
    for (const action of ["pause", "resume", "unsubscribe"] as const) {
      expect(isAdminAlertActionAllowed("unsubscribed", action)).toBe(false);
    }
  });
});

describe("nextStatusForAdminAlertAction", () => {
  it("maps each action to its destination status", () => {
    expect(nextStatusForAdminAlertAction("pause")).toBe("paused");
    expect(nextStatusForAdminAlertAction("resume")).toBe("active");
    expect(nextStatusForAdminAlertAction("unsubscribe")).toBe("unsubscribed");
  });
});

describe("isConfirmable", () => {
  it("only pending_confirmation is confirmable", () => {
    expect(isConfirmable("pending_confirmation")).toBe(true);
    expect(isConfirmable("active")).toBe(false);
    expect(isConfirmable("triggered")).toBe(false);
    expect(isConfirmable("paused")).toBe(false);
    expect(isConfirmable("unsubscribed")).toBe(false);
  });
});

describe("isUnsubscribable", () => {
  it("every status except unsubscribed is unsubscribable", () => {
    expect(isUnsubscribable("pending_confirmation")).toBe(true);
    expect(isUnsubscribable("active")).toBe(true);
    expect(isUnsubscribable("paused")).toBe(true);
    expect(isUnsubscribable("triggered")).toBe(true);
    expect(isUnsubscribable("unsubscribed")).toBe(false);
  });
});

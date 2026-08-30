import { describe, expect, it } from "vitest";

import { statusBadgeTone } from "./status-badge";

describe("statusBadgeTone — save (green)", () => {
  it.each(["active", "healthy", "connected", "published", "approved", "succeeded", "valid", "configured"])(
    "maps '%s' to save",
    (status) => {
      expect(statusBadgeTone(status)).toBe("save");
    }
  );
});

describe("statusBadgeTone — warn (amber)", () => {
  it.each(["attention", "pending_review", "scheduled", "candidate", "refresh_needed", "busy"])(
    "maps '%s' to warn",
    (status) => {
      expect(statusBadgeTone(status)).toBe("warn");
    }
  );
});

describe("statusBadgeTone — danger (red)", () => {
  it.each(["failed", "rejected", "stale", "disconnected", "expired", "error"])("maps '%s' to danger", (status) => {
    expect(statusBadgeTone(status)).toBe("danger");
  });
});

describe("statusBadgeTone — info (blue)", () => {
  it.each(["running", "publishing", "claimed", "started"])("maps '%s' to info", (status) => {
    expect(statusBadgeTone(status)).toBe("info");
  });
});

describe("statusBadgeTone — neutral (gray)", () => {
  it.each(["inactive", "draft", "cancelled", "not_configured", "unknown", "disabled"])(
    "maps '%s' to neutral",
    (status) => {
      expect(statusBadgeTone(status)).toBe("neutral");
    }
  );
});

describe("statusBadgeTone — unknown status", () => {
  it("defaults to neutral rather than throwing", () => {
    expect(() => statusBadgeTone("some-future-status-nobody-mapped-yet")).not.toThrow();
    expect(statusBadgeTone("some-future-status-nobody-mapped-yet")).toBe("neutral");
  });
});

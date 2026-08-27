import { describe, expect, it } from "vitest";

import { isRetryableStatus } from "./retry-policy";

describe("isRetryableStatus", () => {
  it("allows retrying a failed run", () => {
    expect(isRetryableStatus("failed")).toBe(true);
  });

  it("allows retrying a cancelled run", () => {
    expect(isRetryableStatus("cancelled")).toBe(true);
  });

  it("rejects retrying a succeeded run", () => {
    expect(isRetryableStatus("succeeded")).toBe(false);
  });

  it("rejects retrying a running run", () => {
    expect(isRetryableStatus("running")).toBe(false);
  });

  it("rejects retrying a queued run", () => {
    expect(isRetryableStatus("queued")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { computeCandidateIdentityFingerprint, computeSourceIdentityFingerprint } from "./identity-fingerprint";

describe("computeSourceIdentityFingerprint", () => {
  it("is deterministic for identical identity fields", () => {
    const a = computeSourceIdentityFingerprint({ brand: "razer", model: "barracuda x" });
    const b = computeSourceIdentityFingerprint({ brand: "razer", model: "barracuda x" });

    expect(a).toBe(b);
  });

  it("is case/whitespace-insensitive", () => {
    const a = computeSourceIdentityFingerprint({ brand: "Razer", model: "Barracuda X" });
    const b = computeSourceIdentityFingerprint({ brand: "  razer  ", model: "barracuda x" });

    expect(a).toBe(b);
  });

  it("U: changes when the model changes", () => {
    const a = computeSourceIdentityFingerprint({ brand: "razer", model: "barracuda x" });
    const b = computeSourceIdentityFingerprint({ brand: "razer", model: "barracuda pro" });

    expect(a).not.toBe(b);
  });

  it("changes when variant/category/modelNumber change", () => {
    const base = { brand: "razer", model: "barracuda x" };
    const a = computeSourceIdentityFingerprint(base);
    const b = computeSourceIdentityFingerprint({ ...base, variant: "black" });
    const c = computeSourceIdentityFingerprint({ ...base, modelNumber: "RZ04-1234" });

    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("computeCandidateIdentityFingerprint", () => {
  it("is deterministic and case/whitespace-insensitive", () => {
    const a = computeCandidateIdentityFingerprint("Razer Barracuda X Wireless Gaming Headset");
    const b = computeCandidateIdentityFingerprint("  razer barracuda x   wireless gaming headset  ");

    expect(a).toBe(b);
  });

  it("U: changes when the title changes at all", () => {
    const a = computeCandidateIdentityFingerprint("Razer Barracuda X Wireless Gaming Headset");
    const b = computeCandidateIdentityFingerprint("Razer Barracuda X V2 Pro Wireless Gaming Headset");

    expect(a).not.toBe(b);
  });
});

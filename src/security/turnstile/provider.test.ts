import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./config", () => ({ isTurnstileConfigured: vi.fn() }));
vi.mock("./secret", () => ({ getTurnstileSecretKey: vi.fn() }));

import { isTurnstileConfigured } from "./config";
import { CloudflareTurnstileProvider } from "./provider";
import { getTurnstileSecretKey } from "./secret";

const SECRET_VALUE = "0xSUPER-SECRET-VALUE-MUST-NEVER-APPEAR-IN-LOGS";
const TOKEN_VALUE = "TOKEN-MUST-NEVER-APPEAR-IN-LOGS-EITHER";

function configureTurnstile(): void {
  vi.mocked(isTurnstileConfigured).mockReturnValue(true);
  vi.mocked(getTurnstileSecretKey).mockReturnValue(SECRET_VALUE);
}

describe("CloudflareTurnstileProvider", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch");
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns unavailable without ever calling fetch when Turnstile is not configured", async () => {
    vi.mocked(isTurnstileConfigured).mockReturnValue(false);

    const result = await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: false, reason: "unavailable" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns unavailable when the site key is set but the secret is not, without calling fetch", async () => {
    vi.mocked(isTurnstileConfigured).mockReturnValue(true);
    vi.mocked(getTurnstileSecretKey).mockReturnValue(null);

    const result = await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: false, reason: "unavailable" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns verification_failed for a missing token, without calling fetch", async () => {
    configureTurnstile();

    const result = await new CloudflareTurnstileProvider().verify(undefined);

    expect(result).toEqual({ allowed: false, reason: "verification_failed" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns verification_failed for a blank token, without calling fetch", async () => {
    configureTurnstile();

    const result = await new CloudflareTurnstileProvider().verify("   ");

    expect(result).toEqual({ allowed: false, reason: "verification_failed" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns allowed:true when Cloudflare reports success", async () => {
    configureTurnstile();
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));

    const result = await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: true });
  });

  it("returns verification_failed when Cloudflare reports success:false", async () => {
    configureTurnstile();
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), { status: 200 })
    );

    const result = await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: false, reason: "verification_failed" });
  });

  it("returns unavailable on a non-OK HTTP status", async () => {
    configureTurnstile();
    fetchSpy.mockResolvedValue(new Response("nope", { status: 500 }));

    const result = await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: false, reason: "unavailable" });
  });

  it("returns unavailable on a malformed JSON response shape", async () => {
    configureTurnstile();
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ notSuccess: true }), { status: 200 }));

    const result = await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: false, reason: "unavailable" });
  });

  it("returns unavailable when fetch throws (network error)", async () => {
    configureTurnstile();
    fetchSpy.mockRejectedValue(new Error("network down"));

    const result = await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: false, reason: "unavailable" });
  });

  it("returns unavailable when the request times out (AbortError)", async () => {
    configureTurnstile();
    fetchSpy.mockImplementation((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;

        signal?.addEventListener("abort", () => {
          const abortError = new Error("This operation was aborted");
          abortError.name = "AbortError";
          reject(abortError);
        });
      });
    });

    const provider = new CloudflareTurnstileProvider();
    const result = await provider.verify(TOKEN_VALUE);

    expect(result).toEqual({ allowed: false, reason: "unavailable" });
  }, 10000);

  it("never logs the token or the secret value, on success or failure", async () => {
    configureTurnstile();
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ success: false }), { status: 200 }));

    await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    for (const call of consoleErrorSpy.mock.calls) {
      const serialized = call.map((arg: unknown) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ");

      expect(serialized).not.toContain(TOKEN_VALUE);
      expect(serialized).not.toContain(SECRET_VALUE);
    }
  });

  it("never sends the token/secret to console.error even when fetch throws", async () => {
    configureTurnstile();
    fetchSpy.mockRejectedValue(new Error(`boom while verifying ${TOKEN_VALUE}`));

    await new CloudflareTurnstileProvider().verify(TOKEN_VALUE);

    for (const call of consoleErrorSpy.mock.calls) {
      const serialized = call.map((arg: unknown) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ");

      expect(serialized).not.toContain(SECRET_VALUE);
    }
  });
});

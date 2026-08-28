import { afterEach, describe, expect, it, vi } from "vitest";

import { executeGraphQlRequest, type GraphQlRequestHeaders } from "./graphql-client";

const ENDPOINT = "https://example.invalid/graphql";
const BODY = { query: "query { ping }" };

/** A trivial, clearly-fake header builder — never the real signing algorithm, just enough to exercise the transport. */
const fakeHeaders = (): GraphQlRequestHeaders => ({ "x-test": "1" });

function jsonResponse(status: number, body: unknown, ok = status >= 200 && status < 300): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("executeGraphQlRequest — endpoint validation", () => {
  it("rejects a missing endpoint without ever calling fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await executeGraphQlRequest({ endpoint: "" }, BODY, fakeHeaders);

    expect(result).toEqual({
      ok: false,
      error: { kind: "invalid_endpoint", message: expect.any(String), retryable: false },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a non-http(s) endpoint (e.g. a typo'd scheme) without calling fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await executeGraphQlRequest({ endpoint: "ftp://example.invalid/graphql" }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("invalid_endpoint");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects an unparseable endpoint string", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await executeGraphQlRequest({ endpoint: "not a url" }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("executeGraphQlRequest — HTTP failure classification", () => {
  it("classifies a 500 as http_error and retryable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {})));

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result).toEqual({
      ok: false,
      error: { kind: "http_error", message: expect.any(String), httpStatus: 500, retryable: true },
    });
  });

  it("classifies a 404 as http_error and NOT retryable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(404, {})));

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("http_error");
      expect(result.error.retryable).toBe(false);
    }
  });

  it("classifies a 401 as http_error and NOT retryable (a bad signature will never fix itself by retrying)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(401, {})));

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.retryable).toBe(false);
  });
});

describe("executeGraphQlRequest — rate-limit classification", () => {
  it("classifies HTTP 429 as rate_limited and retryable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(429, {})));

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result).toEqual({
      ok: false,
      error: { kind: "rate_limited", message: expect.any(String), httpStatus: 429, retryable: true },
    });
  });

  it("classifies a GraphQL-level error carrying a rate-limit extension code as rate_limited", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(200, {
          errors: [{ message: "Too many requests", extensions: { code: "RATE_LIMITED" } }],
        })
      )
    );

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("rate_limited");
      expect(result.error.retryable).toBe(true);
    }
  });
});

describe("executeGraphQlRequest — GraphQL-level errors", () => {
  it("classifies a plain `errors` array as graphql_errors and not retryable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(200, {
          errors: [{ message: "Invalid input", path: ["input", "keyword"] }],
        })
      )
    );

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("graphql_errors");
      expect(result.error.retryable).toBe(false);
      expect(result.error.graphQlErrors).toEqual([{ message: "Invalid input", path: ["input", "keyword"], extensions: undefined }]);
    }
  });

  it("does not crash on a malformed error entry (not an object)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { errors: ["oops"] })));

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("graphql_errors");
  });
});

describe("executeGraphQlRequest — timeout", () => {
  it("classifies an aborted request as timeout and retryable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("This operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      })
    );

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT, timeoutMs: 5 }, BODY, fakeHeaders);

    expect(result).toEqual({
      ok: false,
      error: { kind: "timeout", message: expect.stringContaining("5ms"), retryable: true },
    });
  });
});

describe("executeGraphQlRequest — network failure", () => {
  it("classifies a raw fetch rejection (DNS/connection failure) as network and retryable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("getaddrinfo ENOTFOUND example.invalid");
      })
    );

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result).toEqual({
      ok: false,
      error: { kind: "network", message: expect.stringContaining("ENOTFOUND"), retryable: true },
    });
  });
});

describe("executeGraphQlRequest — malformed response", () => {
  it("classifies a body that isn't valid JSON as invalid_response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: () => Promise.reject(new Error("Unexpected token")) }) as unknown as Response)
    );

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result).toEqual({
      ok: false,
      error: { kind: "invalid_response", message: expect.any(String), retryable: false },
    });
  });

  it("classifies a JSON array response body as invalid_response (not an object envelope)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, [1, 2, 3])));

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("invalid_response");
  });

  it("classifies a response with neither `data` nor `errors` as invalid_response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { somethingElse: true })));

    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("invalid_response");
  });
});

describe("executeGraphQlRequest — success", () => {
  it("returns the `data` payload on a clean 200 response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, { data: { ping: "pong" } })));

    const result = await executeGraphQlRequest<{ ping: string }>({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(result).toEqual({ ok: true, data: { ping: "pong" } });
  });

  it("signs the exact serialized body it sends — buildHeaders receives the same JSON string used as the fetch body", async () => {
    let capturedBody: string | undefined;
    let capturedSerializedForSigning: string | undefined;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = init?.body as string;
        return jsonResponse(200, { data: {} });
      })
    );

    await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, (serialized) => {
      capturedSerializedForSigning = serialized;
      return { "x-test": "1" };
    });

    expect(capturedSerializedForSigning).toBe(capturedBody);
    expect(capturedBody).toBe(JSON.stringify(BODY));
  });
});

describe("executeGraphQlRequest — safety", () => {
  it("never logs anything to the console, in success or failure", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {})));

    await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, fakeHeaders);

    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();

    logSpy.mockRestore();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("never includes header values (where a real signature would live) in a returned error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {})));

    const secretLookingHeaders = () => ({ "x-signature": "super-secret-signature-value" });
    const result = await executeGraphQlRequest({ endpoint: ENDPOINT }, BODY, secretLookingHeaders);

    expect(JSON.stringify(result)).not.toContain("super-secret-signature-value");
  });
});

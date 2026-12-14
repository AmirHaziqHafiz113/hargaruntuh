import { describe, expect, it } from "vitest";

import { categorizeFetchFailure } from "./diagnostics";

describe("categorizeFetchFailure — safe, deterministic, categorical only", () => {
  it.each([
    ["http_error", 403, "fetch_http_403"],
    ["http_error", 404, "fetch_http_404"],
    ["http_error", 429, "fetch_http_429"],
    ["http_error", 410, "fetch_http_4xx"],
    ["http_error", 503, "fetch_http_5xx"],
    ["http_error", undefined, "fetch_http_other"],
    ["timeout", undefined, "fetch_timeout"],
    ["too_many_redirects", undefined, "fetch_redirect_rejected"],
    ["redirect_out_of_scope", undefined, "fetch_redirect_rejected"],
    ["network_error", undefined, "fetch_network_error"],
    ["request_refused", undefined, "fetch_request_headroom"],
    ["budget_exhausted", undefined, "fetch_budget_exhausted"],
    ["unsupported_content_type", undefined, "fetch_unsupported_response"],
    ["response_too_large", undefined, "fetch_unsupported_response"],
    ["invalid_url", undefined, "fetch_url_rejected"],
  ])("%s (%s) -> %s", (reason, status, expected) => {
    expect(categorizeFetchFailure(reason, status)).toBe(expected);
  });
});

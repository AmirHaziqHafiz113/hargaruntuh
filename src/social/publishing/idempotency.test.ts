import { describe, expect, it } from "vitest";

import { buildPublishIdempotencyKey } from "./idempotency";

describe("buildPublishIdempotencyKey", () => {
  it("is deterministic — the same input always produces the same key", () => {
    const input = { postId: "post-1", contentVersion: 1, platform: "x" };

    expect(buildPublishIdempotencyKey(input)).toBe(buildPublishIdempotencyKey({ ...input }));
  });

  it("composes platform, post id, and content version into one readable string", () => {
    expect(buildPublishIdempotencyKey({ postId: "abc-123", contentVersion: 2, platform: "threads" })).toBe(
      "threads:abc-123:v2"
    );
  });

  it("differs when only the content version changes — a regenerated version gets its own key", () => {
    const v1 = buildPublishIdempotencyKey({ postId: "post-1", contentVersion: 1, platform: "x" });
    const v2 = buildPublishIdempotencyKey({ postId: "post-1", contentVersion: 2, platform: "x" });

    expect(v1).not.toBe(v2);
  });

  it("differs when only the platform changes — the same deal's x and threads posts never collide", () => {
    const xKey = buildPublishIdempotencyKey({ postId: "post-1", contentVersion: 1, platform: "x" });
    const threadsKey = buildPublishIdempotencyKey({ postId: "post-1", contentVersion: 1, platform: "threads" });

    expect(xKey).not.toBe(threadsKey);
  });

  it("differs when only the post id changes", () => {
    const a = buildPublishIdempotencyKey({ postId: "post-a", contentVersion: 1, platform: "x" });
    const b = buildPublishIdempotencyKey({ postId: "post-b", contentVersion: 1, platform: "x" });

    expect(a).not.toBe(b);
  });
});

import { describe, expect, it } from "vitest";

import { normalizeRootUrl } from "./url";

describe("normalizeRootUrl", () => {
  it("accepts a valid https URL", () => {
    const result = normalizeRootUrl("https://www.harveynorman.com.my/");

    expect(result).toEqual({
      ok: true,
      value: { href: "https://www.harveynorman.com.my/", hostname: "www.harveynorman.com.my" },
    });
  });

  it("accepts a valid http URL", () => {
    const result = normalizeRootUrl("http://example.com/");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("http://example.com/");
  });

  it("strips the fragment", () => {
    const result = normalizeRootUrl("https://example.com/#sale");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("https://example.com/");
  });

  it("normalizes hostname casing", () => {
    const result = normalizeRootUrl("https://WWW.Example.COM/");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.hostname).toBe("www.example.com");
  });

  it("strips the default port for https", () => {
    const result = normalizeRootUrl("https://example.com:443/");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("https://example.com/");
  });

  it("strips the default port for http", () => {
    const result = normalizeRootUrl("http://example.com:80/");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("http://example.com/");
  });

  it("keeps a non-default port", () => {
    const result = normalizeRootUrl("https://example.com:8443/");

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.href).toBe("https://example.com:8443/");
  });

  it("normalizes a bare host and a trailing-slash host to the same value", () => {
    const bare = normalizeRootUrl("https://example.com");
    const slash = normalizeRootUrl("https://example.com/");
    const fragment = normalizeRootUrl("https://example.com/#sale");

    expect(bare.ok && bare.value.href).toBe("https://example.com/");
    expect(slash.ok && slash.value.href).toBe("https://example.com/");
    expect(fragment.ok && fragment.value.href).toBe("https://example.com/");
  });

  it("rejects javascript: URLs", () => {
    const result = normalizeRootUrl("javascript:alert(1)");

    expect(result.ok).toBe(false);
  });

  it("rejects data: URLs", () => {
    const result = normalizeRootUrl("data:text/html,<script>alert(1)</script>");

    expect(result.ok).toBe(false);
  });

  it("rejects file: URLs", () => {
    const result = normalizeRootUrl("file:///etc/passwd");

    expect(result.ok).toBe(false);
  });

  it("rejects ftp: URLs", () => {
    const result = normalizeRootUrl("ftp://example.com/");

    expect(result.ok).toBe(false);
  });

  it("rejects credentials in the URL", () => {
    const result = normalizeRootUrl("https://user:pass@example.com/");

    expect(result.ok).toBe(false);
  });

  it("rejects localhost", () => {
    expect(normalizeRootUrl("http://localhost/").ok).toBe(false);
    expect(normalizeRootUrl("http://localhost:3000/").ok).toBe(false);
    expect(normalizeRootUrl("http://foo.localhost/").ok).toBe(false);
  });

  it("rejects IPv4 loopback", () => {
    expect(normalizeRootUrl("http://127.0.0.1/").ok).toBe(false);
    expect(normalizeRootUrl("http://127.5.5.5/").ok).toBe(false);
  });

  it("rejects IPv6 loopback", () => {
    expect(normalizeRootUrl("http://[::1]/").ok).toBe(false);
  });

  it("rejects private IPv4 literals", () => {
    expect(normalizeRootUrl("http://10.0.0.5/").ok).toBe(false);
    expect(normalizeRootUrl("http://172.16.0.5/").ok).toBe(false);
    expect(normalizeRootUrl("http://172.31.255.255/").ok).toBe(false);
    expect(normalizeRootUrl("http://192.168.1.1/").ok).toBe(false);
    expect(normalizeRootUrl("http://169.254.1.1/").ok).toBe(false);
  });

  it("does not falsely reject a public IPv4 address that merely resembles a private one", () => {
    // 172.15.x.x and 172.32.x.x are outside the 172.16.0.0/12 private range.
    expect(normalizeRootUrl("http://172.15.0.1/").ok).toBe(true);
    expect(normalizeRootUrl("http://172.32.0.1/").ok).toBe(true);
  });

  it("rejects a malformed URL", () => {
    expect(normalizeRootUrl("not a url").ok).toBe(false);
    expect(normalizeRootUrl("").ok).toBe(false);
    expect(normalizeRootUrl("   ").ok).toBe(false);
    expect(normalizeRootUrl("https://").ok).toBe(false);
  });
});

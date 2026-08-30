import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Regression test for the production 500 that hit every authenticated
 * /admin request after the admin redesign: AdminShell (a Server Component,
 * no "use client") used to import `adminNavGroups` from
 * "@/config/admin-nav" and forward it as a `groups` prop into
 * AdminSidebarNav/AdminMobileNav (both "use client"). Each AdminNavItem's
 * `icon` is a React component reference — function values can't be
 * serialized across the Server -> Client prop boundary, so React threw
 * ("Functions cannot be passed directly to Client Components...") on every
 * render once a real admin reached AdminShell. Cloudflare's `wrangler tail`
 * still reported the request outcome as "Ok" because the Worker itself
 * never threw — Next caught the render error internally and formatted the
 * 500 response. An unauthenticated smoke test never exercised this path at
 * all: requireAdmin() redirects to /admin/login before AdminShell ever
 * renders.
 *
 * There's no jsdom/testing-library/RSC-render harness in this repo (see
 * vitest.config.mts's "no React rendering is tested here" note), so this
 * doesn't literally re-run the Flight serializer. Instead it pins the
 * actual fix at the source level: the nav config — and its function-valued
 * `icon` fields — must stay entirely on the client side of the boundary.
 */
function readComponentSource(fileName: string): string {
  return readFileSync(path.resolve(import.meta.dirname, fileName), "utf8");
}

describe("admin nav config stays on the client side of the RSC boundary", () => {
  it("AdminShell (Server Component) never imports or forwards adminNavGroups", () => {
    const source = readComponentSource("AdminShell.tsx");

    expect(source).not.toContain('"use client"');
    expect(source).not.toMatch(/from\s*["']@\/config\/admin-nav["']/);
    expect(source).not.toMatch(/\bgroups=\{/);
  });

  it("AdminSidebarNav is a client component that imports the nav config itself", () => {
    const source = readComponentSource("AdminSidebarNav.tsx");

    expect(source).toContain('"use client"');
    expect(source).toMatch(/import\s*\{[^}]*\badminNavGroups\b[^}]*\}\s*from\s*["']@\/config\/admin-nav["']/);
    expect(source).not.toMatch(/groups\s*:\s*AdminNavGroup/);
  });

  it("AdminMobileNav is a client component that never receives groups as a prop", () => {
    const source = readComponentSource("AdminMobileNav.tsx");

    expect(source).toContain('"use client"');
    expect(source).not.toMatch(/groups\s*:\s*AdminNavGroup/);
    expect(source).not.toMatch(/<AdminSidebarNav\s+groups=/);
  });
});

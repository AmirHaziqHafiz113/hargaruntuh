#!/usr/bin/env node
/**
 * Reusable HTTP smoke checker ("CHEAPSKIT PRODUCTION STABILITY HARDENING"
 * Parts 14/15). Hits a fixed list of representative routes against a given
 * base URL and reports status + duration for each — never embeds an admin
 * password/token (the one authenticated-only route checked here,
 * /admin/sources/shopee, is asserted against its expected UNAUTHENTICATED
 * redirect, never by logging in).
 *
 * Used by both:
 *   npm run verify:production   -> BASE_URL=https://cheapskit.com node scripts/smoke-routes.mjs
 *   the local pre-deploy smoke step (scripts/smoke-local.mjs), which
 *     starts `vinext dev` itself and points this at http://localhost:PORT
 *
 * Exit code is non-zero if any route fails its expectation — a public
 * route returning 5xx, a request hanging past the timeout, or an
 * unexpected redirect.
 */

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Each entry: { path, expect: "2xx" | "redirect" }. "redirect" routes are
 * ones this smoke test EXPECTS to redirect when unauthenticated (e.g. an
 * admin page) — a 200 there would actually be suspicious (an auth bypass),
 * and a 5xx is still always a failure regardless of which expectation
 * applies.
 */
const ROUTES = [
  { path: "/", expect: "2xx" },
  { path: "/deals", expect: "2xx" },
  { path: "/products", expect: "2xx" },
  { path: "/search", expect: "2xx" },
  { path: "/search?q=senq", expect: "2xx" },
  { path: "/how-it-works", expect: "2xx" },
  // Authenticated-only — automation cannot safely log in, so this checks
  // the expected redirect-to-login instead (task Part 14: "test an
  // appropriate expected redirect/status rather than embedding
  // credentials").
  { path: "/admin", expect: "redirect" },
];

function isRedirectStatus(status) {
  return status >= 300 && status < 400;
}

async function checkRoute(baseUrl, route, timeoutMs) {
  const url = new URL(route.path, baseUrl).toString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await fetch(url, { redirect: "manual", signal: controller.signal });
    const durationMs = Date.now() - startedAt;
    const status = response.status;

    let ok;
    let reason = "";

    if (status >= 500) {
      ok = false;
      reason = `unexpected 5xx (${status})`;
    } else if (route.expect === "2xx") {
      ok = status >= 200 && status < 300;
      reason = ok ? "" : `expected 2xx, got ${status}`;
    } else {
      ok = isRedirectStatus(status) || status === 401 || status === 403;
      reason = ok ? "" : `expected a redirect/401/403 (unauthenticated), got ${status}`;
    }

    return { path: route.path, status, durationMs, ok, reason };
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const timedOut = error?.name === "AbortError";

    return {
      path: route.path,
      status: null,
      durationMs,
      ok: false,
      reason: timedOut ? `timed out after ${timeoutMs}ms` : `request failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function runSmoke(baseUrl, { timeoutMs = DEFAULT_TIMEOUT_MS, routes = ROUTES } = {}) {
  const results = [];

  for (const route of routes) {
    results.push(await checkRoute(baseUrl, route, timeoutMs));
  }

  return results;
}

function printResults(results) {
  for (const result of results) {
    const statusLabel = result.status ?? "—";
    const line = `  ${result.ok ? "PASS" : "FAIL"}  ${String(statusLabel).padEnd(4)} ${result.durationMs.toString().padStart(6)}ms  ${result.path}`;

    console.log(line + (result.reason ? `  (${result.reason})` : ""));
  }
}

async function main() {
  const baseUrl = process.env.SMOKE_BASE_URL || process.argv[2];

  if (!baseUrl) {
    console.error("smoke-routes: no base URL given. Usage: SMOKE_BASE_URL=https://cheapskit.com node scripts/smoke-routes.mjs");
    process.exit(1);
  }

  console.log(`Smoke-testing ${baseUrl}\n`);

  const results = await runSmoke(baseUrl);

  printResults(results);

  const failures = results.filter((r) => !r.ok);

  if (failures.length > 0) {
    console.error(`\n${failures.length} route(s) failed.`);
    process.exit(1);
  }

  console.log("\nAll routes passed.");
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}

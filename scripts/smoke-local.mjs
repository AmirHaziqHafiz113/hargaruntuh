#!/usr/bin/env node
/**
 * Local production-equivalent smoke test ("CHEAPSKIT PRODUCTION STABILITY
 * HARDENING" Part 15): a successful build alone is insufficient — this
 * actually STARTS the Vinext dev runtime and makes real HTTP requests
 * against representative pages before a release is considered verified.
 *
 * Starts `vinext dev` on a dedicated port, waits for it to accept
 * connections, runs the same route list as scripts/smoke-routes.mjs
 * against it, then always tears the server down (success or failure).
 */

import { spawn } from "node:child_process";

import { runSmoke } from "./smoke-routes.mjs";

const PORT = process.env.SMOKE_LOCAL_PORT || "3099";
const BASE_URL = `http://localhost:${PORT}`;
const STARTUP_TIMEOUT_MS = 120_000; // vinext dev establishes a remote Cloudflare dev connection first, which can take 30s+
const POLL_INTERVAL_MS = 1000;

function waitForServerReady(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  return new Promise((resolve, reject) => {
    const attempt = async () => {
      try {
        const response = await fetch(baseUrl, { redirect: "manual" });

        // Any response at all (even a 404/500 page) means the server is
        // up and routing — that's all this readiness check needs; the
        // actual smoke assertions run afterward.
        if (response.status) {
          resolve();

          return;
        }
      } catch {
        // Not up yet — keep polling.
      }

      if (Date.now() > deadline) {
        reject(new Error(`Local Vinext server did not become ready within ${timeoutMs}ms`));

        return;
      }

      setTimeout(attempt, POLL_INTERVAL_MS);
    };

    attempt();
  });
}

async function main() {
  console.log(`Starting local Vinext dev server on port ${PORT}...`);

  const server = spawn("npx", ["vinext", "dev", "--port", PORT], {
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
  });

  let serverOutput = "";

  server.stdout?.on("data", (chunk) => {
    serverOutput += chunk.toString();
  });
  server.stderr?.on("data", (chunk) => {
    serverOutput += chunk.toString();
  });

  const shutdown = () => {
    server.kill("SIGTERM");
  };

  process.on("exit", shutdown);

  try {
    await waitForServerReady(BASE_URL, STARTUP_TIMEOUT_MS);
    console.log("Server is up — running smoke checks...\n");

    const results = await runSmoke(BASE_URL);

    for (const result of results) {
      const statusLabel = result.status ?? "—";

      console.log(`  ${result.ok ? "PASS" : "FAIL"}  ${String(statusLabel).padEnd(4)} ${result.durationMs.toString().padStart(6)}ms  ${result.path}${result.reason ? `  (${result.reason})` : ""}`);
    }

    const failures = results.filter((r) => !r.ok);

    if (failures.length > 0) {
      console.error(`\n${failures.length} local smoke check(s) failed.`);
      shutdown();
      process.exit(1);
    }

    console.log("\nAll local smoke checks passed.");
    shutdown();
    process.exit(0);
  } catch (error) {
    console.error("smoke-local failed:", error instanceof Error ? error.message : error);
    console.error("\n--- server output ---\n" + serverOutput.slice(-4000));
    shutdown();
    process.exit(1);
  }
}

main();

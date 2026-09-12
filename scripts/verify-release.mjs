#!/usr/bin/env node
/**
 * Release verification orchestrator ("CHEAPSKIT PRODUCTION STABILITY
 * HARDENING" Part 12). Runs the standard checks PLUS the Cheapskit-specific
 * ones this task adds — a single command that fails fast and tells you
 * exactly which stage broke, rather than five separate commands a
 * deployer has to remember to run in the right order.
 *
 * Stages (in order — each must pass before the next runs):
 *   1. vitest        (npx vitest run --no-file-parallelism)
 *   2. typecheck     (npx tsc --noEmit)
 *   3. lint          (npx eslint .)
 *   4. build         (npm run build:vinext)
 *   5. schema check  (scripts/check-schema.mjs --fail-on-core-missing)
 *   6. local smoke   (scripts/smoke-local.mjs — actually starts Vinext and
 *                      makes real HTTP requests, per Part 15)
 *
 * Never applies a migration, never deploys, never modifies the database —
 * this is read-only verification only.
 *
 * Usage: npm run verify:release
 *        npm run verify:release -- --skip-smoke   (skip stage 6, e.g. in a
 *          sandboxed CI runner where starting a full server isn't possible)
 */

import { spawnSync } from "node:child_process";

const skipSmoke = process.argv.includes("--skip-smoke");

const stages = [
  { name: "vitest", command: "npx", args: ["vitest", "run", "--no-file-parallelism"] },
  { name: "typecheck", command: "npx", args: ["tsc", "--noEmit"] },
  { name: "lint", command: "npx", args: ["eslint", "."] },
  { name: "build", command: "npm", args: ["run", "build:vinext"] },
  { name: "schema check", command: "node", args: ["scripts/check-schema.mjs", "--fail-on-core-missing"] },
];

if (!skipSmoke) {
  stages.push({ name: "local smoke", command: "node", args: ["scripts/smoke-local.mjs"] });
}

console.log("Cheapskit release verification\n" + "=".repeat(40));

for (const stage of stages) {
  console.log(`\n>>> ${stage.name}`);

  const result = spawnSync(stage.command, stage.args, { stdio: "inherit" });

  if (result.status !== 0) {
    console.error(`\n✗ FAILED at stage: ${stage.name}`);
    console.error("Release verification stopped — fix the failure above before deploying.");
    process.exit(result.status ?? 1);
  }

  console.log(`✓ ${stage.name} passed`);
}

console.log("\n" + "=".repeat(40));
console.log("✓ All release checks passed.");

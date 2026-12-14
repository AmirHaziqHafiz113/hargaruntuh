/**
 * Structural CPU protection (Cloudflare Free CPU cannot be emulated locally, so the import graph is the guard).
 *
 * Production incident: the reconciliation patch added a STATIC import of intelligence/reconcile from the maintenance
 * pass, which the cron entry (cloudflare-scheduled-handler) imports on EVERY tick — dragging the reconciliation/fusion
 * modules into the scheduled bundle's evaluation for ordinary foreground ticks. Rule: the cron entry's static graph must
 * not contain reconciliation; it is reached only through dynamic import() from the two allowed branches.
 */

import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { INLINE_RECONCILE_BATCH, INLINE_RECONCILE_COST } from "./refresh-job";
import { RECONCILE_INLINE_BATCH, RECONCILE_INLINE_COST, RECONCILE_MAINTENANCE_BATCH, RECONCILE_MAINTENANCE_COST } from "./reconcile";
import { INTELLIGENCE_RECONCILE_RESERVED_COST } from "@/operations/scheduler/run-intelligence-maintenance";

const SRC = path.resolve(__dirname, "..");
const ENTRY = path.join(SRC, "operations/scheduler/cloudflare-scheduled-handler.ts");
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?["']([^"']+)["']/gm;

function resolveModule(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;

  if (!base) return null;

  for (const suffix of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    const candidate = base + suffix;

    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }

  return null;
}

/** Every module statically (value-)imported, transitively, from `entry`. Dynamic import() and `import type` are excluded. */
function staticGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];

  while (stack.length > 0) {
    const file = stack.pop()!;

    if (seen.has(file)) continue;

    seen.add(file);

    for (const match of fs.readFileSync(file, "utf8").matchAll(STATIC_IMPORT)) {
      const resolved = resolveModule(file, match[1]);

      if (resolved && !/\.test\.tsx?$/.test(resolved)) stack.push(resolved);
    }
  }

  return new Set([...seen].map((file) => path.relative(SRC, file)));
}

describe("cron entry import boundary", () => {
  const graph = staticGraph(ENTRY);

  it("the scheduled entrypoint's static graph contains no reconciliation code", () => {
    for (const forbidden of ["intelligence/reconcile.ts", "intelligence/reconcile-repository.ts", "intelligence/cached-observations.ts"]) {
      expect(graph.has(forbidden), forbidden).toBe(false);
    }
  });

  it("nor any Stage 12 engine, admin, page or component code (only the two tiny pure planner-gate modules)", () => {
    const offenders = [...graph].filter((file) => /^(app|components|lib\/admin)\//.test(file) || (file.startsWith("marketing/") && !["marketing/config.ts", "marketing/schedule-gate.ts"].includes(file)));

    expect(offenders).toEqual([]);
  });

  it("reconciliation is imported only by the maintenance pass and the Market Intelligence job — and only dynamically", () => {
    const importers: string[] = [];
    const staticImporters: string[] = [];
    const walk = (folder: string) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const full = path.join(folder, entry.name);

        if (entry.isDirectory()) {
          walk(full);
          continue;
        }

        if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name) || full.endsWith("intelligence/reconcile.ts")) continue;

        const text = fs.readFileSync(full, "utf8");
        const rel = path.relative(SRC, full);

        if (/["'](?:@\/intelligence\/reconcile|\.\/reconcile)["']/.test(text)) importers.push(rel);
        if ([...text.matchAll(STATIC_IMPORT)].some((match) => /from\s+["'](?:@\/intelligence\/reconcile|\.\/reconcile)["']/.test(match[0]))) staticImporters.push(rel);
      }
    };

    walk(SRC);

    expect(importers.sort()).toEqual(["intelligence/refresh-job.ts", "operations/scheduler/run-intelligence-maintenance.ts"]);
    expect(staticImporters).toEqual([]);
  });
});

describe("reconciliation CPU bounds", () => {
  it("maintenance fuses at most 2 deals, inline at most 1", () => {
    expect(RECONCILE_MAINTENANCE_BATCH).toBeLessThanOrEqual(2);
    expect(RECONCILE_INLINE_BATCH).toBe(1);
  });

  it("the literal costs used by the cron-path modules equal the real worst cases (so they cannot drift)", () => {
    expect(INTELLIGENCE_RECONCILE_RESERVED_COST).toBe(RECONCILE_MAINTENANCE_COST);
    expect(INLINE_RECONCILE_BATCH).toBe(RECONCILE_INLINE_BATCH);
    expect(INLINE_RECONCILE_COST).toBe(RECONCILE_INLINE_COST);
  });
});

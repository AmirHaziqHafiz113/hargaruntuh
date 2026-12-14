import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..");

function readMigration(name: string): string {
  return readFileSync(join(ROOT, "supabase", "migrations", name), "utf8");
}

/** The SQL with line comments stripped — the statements that would actually run. */
function executableSql(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

describe("0031_service_usage_events_event_count.sql", () => {
  const sql = readMigration("0031_service_usage_events_event_count.sql");
  const statements = executableSql(sql);

  it("is marked not-yet-executed and documents how to apply and verify it", () => {
    expect(sql).toMatch(/NOT YET EXECUTED/);
    expect(sql).toMatch(/How to apply/);
    expect(sql).toMatch(/check-schema/);
  });

  it("adds exactly `event_count integer not null default 1`, idempotently", () => {
    expect(statements).toMatch(/alter table public\.service_usage_events\s+add column if not exists event_count integer not null default 1;/i);
  });

  it("is purely additive: no create/drop table, no delete/update/truncate, no other alter", () => {
    expect(statements).not.toMatch(/\bcreate\s+table\b/i);
    expect(statements).not.toMatch(/\bdrop\b/i);
    expect(statements).not.toMatch(/\bdelete\b/i);
    expect(statements).not.toMatch(/\bupdate\b/i);
    expect(statements).not.toMatch(/\btruncate\b/i);
    expect(statements.match(/\balter table\b/gi)).toHaveLength(1);
  });

  it("only touches service_usage_events", () => {
    const tables = [...statements.matchAll(/\bpublic\.([a-z_]+)/gi)].map((match) => match[1]);

    expect(new Set(tables)).toEqual(new Set(["service_usage_events"]));
  });

  it("leaves migration 0028 as an unmodified create-if-not-exists (no alter was added to it)", () => {
    const old = executableSql(readMigration("0028_service_usage_events.sql"));

    expect(old).toMatch(/create table if not exists public\.service_usage_events/i);
    expect(old).not.toMatch(/alter table public\.service_usage_events\s+add column/i);
  });
});

describe("scripts/schema-requirements.mjs (used by npm run check:schema)", async () => {
  const requirements = (await import(join(ROOT, "scripts", "schema-requirements.mjs"))) as {
    OPTIONAL_TABLE_COLUMNS: Array<{ table: string; label: string; columns: string[] }>;
    summarizeColumnProbes: (probes: Array<{ column: string; status: string }>) => { status: string; missingColumns?: string[]; detail?: string };
  };

  it("requires every service_usage_events column the code reads or writes, including event_count", () => {
    const entry = requirements.OPTIONAL_TABLE_COLUMNS.find((candidate) => candidate.table === "service_usage_events");

    expect(entry?.columns).toEqual(expect.arrayContaining(["id", "service", "operation", "occurred_at", "status", "input_units", "output_units", "latency_ms", "metadata", "event_count"]));
  });

  it("its required columns cover the columns usage-events.ts actually inserts", () => {
    const source = readFileSync(join(ROOT, "src", "lib", "observability", "usage-events.ts"), "utf8");
    const entry = requirements.OPTIONAL_TABLE_COLUMNS.find((candidate) => candidate.table === "service_usage_events");

    for (const column of ["service", "operation", "status", "input_units", "output_units", "latency_ms", "metadata", "event_count"]) {
      expect(source).toContain(column);
      expect(entry?.columns).toContain(column);
    }
  });

  it("summarizeColumnProbes: READY only when every column is present; reports exactly which are missing", () => {
    expect(requirements.summarizeColumnProbes([{ column: "a", status: "OK" }, { column: "b", status: "OK" }])).toEqual({ status: "OK", missingColumns: [] });
    expect(requirements.summarizeColumnProbes([{ column: "a", status: "OK" }, { column: "event_count", status: "MISSING" }])).toEqual({ status: "MISSING", missingColumns: ["event_count"] });
    expect(requirements.summarizeColumnProbes([{ column: "a", status: "ERROR" }])).toMatchObject({ status: "ERROR" });
  });
});

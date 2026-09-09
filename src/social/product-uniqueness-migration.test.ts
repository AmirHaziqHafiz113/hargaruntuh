import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Structural checks on the raw SQL of
 * supabase/migrations/0026_social_posts_product_uniqueness.sql — this
 * migration is NOT applied anywhere (no live database this test suite can
 * touch), so its correctness is verified the same way
 * src/operations/scheduler/wrangler-cron.test.ts already verifies
 * wrangler.jsonc: read the file, assert the exact statements/clauses it
 * must contain. This is what "the backfill concept is represented/testable"
 * means for a plain SQL migration with no TypeScript counterpart.
 */
function readMigrationSql(): string {
  return readFileSync(
    join(__dirname, "..", "..", "supabase", "migrations", "0026_social_posts_product_uniqueness.sql"),
    "utf8"
  );
}

describe("0026_social_posts_product_uniqueness.sql", () => {
  it("is explicitly marked as not yet executed", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/NOT YET EXECUTED/);
    expect(sql).toMatch(/DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT/);
  });

  it("A: adds a nullable product_id column referencing products, additively", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/add column if not exists product_id uuid references public\.products/i);
  });

  it("A: backfills existing rows by resolving deal_id -> deals.listing_id -> listings.product_id, guarded to only touch unresolved rows", () => {
    const sql = readMigrationSql();
    const updateStatement = sql.match(/^update public\.social_posts[\s\S]*?;/im)?.[0] ?? "";

    expect(updateStatement).not.toBe("");
    expect(updateStatement).toMatch(/set product_id = l\.product_id/i);
    expect(updateStatement).toMatch(/from public\.deals d/i);
    expect(updateStatement).toMatch(/join public\.listings l on l\.id = d\.listing_id/i);
    expect(updateStatement).toMatch(/where sp\.deal_id = d\.id/i);
    // Never re-touches an already-resolved (or already-manual/null) row.
    expect(updateStatement).toMatch(/and sp\.product_id is null/i);
  });

  it("never destroys or deletes any existing row — the backfill is additive-only", () => {
    const sql = readMigrationSql();

    expect(sql).not.toMatch(/delete\s+from/i);
    expect(sql).not.toMatch(/truncate/i);
  });

  it("adds a plain lookup index on product_id", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/create index if not exists social_posts_product_id_idx on public\.social_posts \(product_id\)/i);
  });

  it("the partial unique index is GLOBAL by product_id alone — never scoped to (product_id, platform) — for exactly the app's blocking statuses (including failed)", () => {
    const sql = readMigrationSql();
    const indexStatement = sql.match(/^create unique index[\s\S]*?;/im)?.[0] ?? "";

    expect(indexStatement).not.toBe("");
    expect(indexStatement).toMatch(/on public\.social_posts \(product_id\)/i);
    expect(indexStatement).not.toMatch(/\(product_id,\s*platform\)/i);
    expect(indexStatement).toMatch(/where product_id is not null/i);

    const statusList = indexStatement.match(/status in \(([^)]+)\)/i)?.[1] ?? "";
    const statuses = statusList.split(",").map((value) => value.trim().replace(/'/g, ""));

    expect(new Set(statuses)).toEqual(
      new Set(["draft", "pending_review", "approved", "scheduled", "publishing", "published", "failed"])
    );
  });

  it("D/E: rejected and cancelled are deliberately excluded from the blocking status list — they remain eligible for regeneration", () => {
    const sql = readMigrationSql();
    const indexStatement = sql.match(/^create unique index[\s\S]*?;/im)?.[0] ?? "";

    expect(indexStatement).not.toMatch(/'rejected'/i);
    expect(indexStatement).not.toMatch(/'cancelled'/i);
  });

  it("re-running the index creation is safe — the old index is dropped (if present) before being recreated", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/drop index if exists public\.social_posts_one_blocking_per_product_idx/i);
  });

  it("A cross-platform example: Product A can never have a blocking row on both X and Threads — the index's own column list proves this, since 'platform' does not participate in it at all", () => {
    const sql = readMigrationSql();
    const indexStatement = sql.match(/^create unique index[\s\S]*?;/im)?.[0] ?? "";

    // The index is declared as `(product_id)` — a single-column index —
    // so Postgres treats any two rows sharing a product_id as duplicates
    // regardless of what their `platform` column holds.
    expect(indexStatement).toMatch(/social_posts_one_blocking_per_product_idx\s*\n?\s*on public\.social_posts \(product_id\)/i);
  });

  it("is wrapped in a single transaction", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/^begin;$/im);
    expect(sql.trimEnd()).toMatch(/^commit;$/im);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Structural checks on the raw SQL of
 * supabase/migrations/0027_affiliate_click_analytics.sql — this migration
 * is NOT applied anywhere (no live database this test suite can touch), so
 * its correctness is verified the same way
 * src/social/product-uniqueness-migration.test.ts already verifies 0026:
 * read the file, assert the exact statements/clauses it must contain.
 */
function readMigrationSql(): string {
  return readFileSync(join(__dirname, "..", "..", "..", "supabase", "migrations", "0027_affiliate_click_analytics.sql"), "utf8");
}

describe("0027_affiliate_click_analytics.sql", () => {
  it("is explicitly marked as not yet executed", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/NOT YET EXECUTED/);
    expect(sql).toMatch(/DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT/);
  });

  it("does not create a second click-events table — additive columns on the existing affiliate_clicks table only", () => {
    const sql = readMigrationSql();

    expect(sql).not.toMatch(/create table/i);
  });

  it("adds every new column, additively", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/add column if not exists product_id uuid references public\.products/i);
    expect(sql).toMatch(/add column if not exists source text/i);
    expect(sql).toMatch(/add column if not exists medium text/i);
    expect(sql).toMatch(/add column if not exists device_type text/i);
    expect(sql).toMatch(/add column if not exists country_code text/i);
    expect(sql).toMatch(/add column if not exists visitor_hash text/i);
  });

  it("backfills product_id via listing_id -> listings.product_id, guarded to only touch unresolved rows, additive-only", () => {
    const sql = readMigrationSql();
    const updateStatement = sql.match(/^update public\.affiliate_clicks[\s\S]*?;/im)?.[0] ?? "";

    expect(updateStatement).not.toBe("");
    expect(updateStatement).toMatch(/set product_id = l\.product_id/i);
    expect(updateStatement).toMatch(/from public\.listings l/i);
    expect(updateStatement).toMatch(/where ac\.listing_id = l\.id/i);
    expect(updateStatement).toMatch(/and ac\.product_id is null/i);
  });

  it("never backfills source/device_type/country_code/visitor_hash for pre-existing rows — no UPDATE statement ever sets any of them", () => {
    const sql = readMigrationSql();
    const updateStatements = sql.match(/^update[\s\S]*?;/gim) ?? [];

    expect(updateStatements.length).toBeGreaterThan(0);

    for (const statement of updateStatements) {
      expect(statement).not.toMatch(/\bsource\s*=/i);
      expect(statement).not.toMatch(/\bdevice_type\s*=/i);
      expect(statement).not.toMatch(/\bcountry_code\s*=/i);
      expect(statement).not.toMatch(/\bvisitor_hash\s*=/i);
    }
  });

  it("never destroys or deletes any existing row — additive-only", () => {
    const sql = readMigrationSql();

    expect(sql).not.toMatch(/delete\s+from/i);
    expect(sql).not.toMatch(/truncate/i);
    expect(sql).not.toMatch(/drop table/i);
    expect(sql).not.toMatch(/drop column/i);
  });

  it("adds partial indexes for product_id and source, scoped to clicked_at", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/create index if not exists affiliate_clicks_product_clicked_idx\s+on public\.affiliate_clicks \(product_id, clicked_at desc\)\s+where product_id is not null/im);
    expect(sql).toMatch(/create index if not exists affiliate_clicks_source_clicked_idx\s+on public\.affiliate_clicks \(source, clicked_at desc\)\s+where source is not null/im);
  });

  it("is wrapped in a single transaction", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/^begin;$/im);
    expect(sql.trimEnd()).toMatch(/^commit;$/im);
  });

  it("D: documents that raw IP is never persisted — the visitor_hash column comment explicitly says so", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/raw ip address[\s\S]{0,200}never[\s\S]{0,50}written/i);
  });
});

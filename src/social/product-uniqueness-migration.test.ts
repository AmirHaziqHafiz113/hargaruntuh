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
 * must contain.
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

  it("adds a nullable product_id column referencing products, additively", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/add column if not exists product_id uuid references public\.products/i);
  });

  it("backfills existing rows by resolving deal_id -> deals.listing_id -> listings.product_id, guarded to only touch unresolved rows", () => {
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

  it("adds nullable campaign_id and sale_event_key columns, additively", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/add column if not exists campaign_id uuid/i);
    expect(sql).toMatch(/add column if not exists sale_event_key text/i);
  });

  it("adds a plain lookup index on campaign_id", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/create index if not exists social_posts_campaign_id_idx on public\.social_posts \(campaign_id\)/i);
  });

  it("removes the ORIGINAL permanent, global per-product unique index", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/drop index if exists public\.social_posts_one_blocking_per_product_idx/i);
  });

  it("the new partial unique index is scoped to (sale_event_key, platform) — never product_id alone, and never global — for exactly the app's blocking statuses (including failed)", () => {
    const sql = readMigrationSql();
    const indexStatement = sql.match(/^create unique index social_posts_one_blocking_per_sale_event_platform_idx[\s\S]*?;/im)?.[0] ?? "";

    expect(indexStatement).not.toBe("");
    expect(indexStatement).toMatch(/on public\.social_posts \(sale_event_key, platform\)/i);
    expect(indexStatement).toMatch(/where sale_event_key is not null/i);

    const statusList = indexStatement.match(/status in \(([^)]+)\)/i)?.[1] ?? "";
    const statuses = statusList.split(",").map((value) => value.trim().replace(/'/g, ""));

    expect(new Set(statuses)).toEqual(
      new Set(["draft", "pending_review", "approved", "scheduled", "publishing", "published", "failed"])
    );
  });

  it("rejected and cancelled are deliberately excluded from the blocking status list — they remain eligible for regeneration", () => {
    const sql = readMigrationSql();
    const indexStatement = sql.match(/^create unique index social_posts_one_blocking_per_sale_event_platform_idx[\s\S]*?;/im)?.[0] ?? "";

    expect(indexStatement).not.toMatch(/'rejected'/i);
    expect(indexStatement).not.toMatch(/'cancelled'/i);
  });

  it("a product may have MULTIPLE distinct sale_event_key values over time — the new index is never scoped to product_id at all, only sale_event_key", () => {
    const sql = readMigrationSql();
    const indexStatement = sql.match(/^create unique index social_posts_one_blocking_per_sale_event_platform_idx[\s\S]*?;/im)?.[0] ?? "";

    expect(indexStatement).not.toMatch(/\(product_id\)/i);
    expect(indexStatement).not.toMatch(/\(product_id,\s*platform\)/i);
  });

  it("does not create a second migration file (0027) — this is still 0026, edited in place", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/still-unapplied 0026, edited in place/i);
  });

  it("is wrapped in a single transaction", () => {
    const sql = readMigrationSql();

    expect(sql).toMatch(/^begin;$/im);
    expect(sql.trimEnd()).toMatch(/^commit;$/im);
  });

  it("deliberately never backfills campaign_id or sale_event_key for pre-existing rows — no UPDATE statement ever sets either column (legacy-history backward-compatibility audit: 'prefer truthful legacy handling over inventing campaign grouping')", () => {
    const sql = readMigrationSql();
    const updateStatements = sql.match(/^update[\s\S]*?;/gim) ?? [];

    expect(updateStatements.length).toBeGreaterThan(0);

    for (const statement of updateStatements) {
      expect(statement).not.toMatch(/\bcampaign_id\s*=/i);
      expect(statement).not.toMatch(/\bsale_event_key\s*=/i);
    }
  });
});

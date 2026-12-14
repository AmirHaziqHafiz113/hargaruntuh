import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { SEED_TARGETS } from "./target-pool";

describe("seed target pool", () => {
  it("is curated (not hundreds), unique, and lower-case", () => {
    const keywords = SEED_TARGETS.map((seed) => seed.keyword);

    expect(SEED_TARGETS.length).toBeGreaterThanOrEqual(30);
    expect(SEED_TARGETS.length).toBeLessThanOrEqual(60);
    expect(new Set(keywords).size).toBe(keywords.length);
    expect(keywords.every((keyword) => keyword === keyword.toLowerCase())).toBe(true);
  });

  it("covers electronics, home, lifestyle and gaming — not only electronics", () => {
    const categories = new Set(SEED_TARGETS.map((seed) => seed.category));

    for (const expected of ["power_charging", "audio", "storage", "home_appliances", "kitchen", "bags_travel", "footwear", "sports", "personal_care", "gaming"]) {
      expect(categories.has(expected)).toBe(true);
    }

    expect(categories.size).toBeGreaterThanOrEqual(12);
  });

  it("includes the required starting targets, starting with the current production keyword", () => {
    const keywords = new Set(SEED_TARGETS.map((seed) => seed.keyword));

    for (const expected of ["power bank", "earbuds", "ssd", "air fryer", "backpack", "gaming headset", "mechanical keyboard", "wifi router", "rice cooker", "luggage"]) {
      expect(keywords.has(expected)).toBe(true);
    }
  });

  it("is identical to the rows seeded by migration 0032 (no drift between code and SQL)", () => {
    const sql = readFileSync(path.resolve(__dirname, "../../supabase/migrations/0032_discovery_engine.sql"), "utf8");
    const seeded = [...sql.matchAll(/^\s*\('([^']+)', '([^']+)'\)[,]?$/gm)].map((match) => ({ keyword: match[1], category: match[2] }));

    expect(seeded).toEqual(SEED_TARGETS.map((seed) => ({ keyword: seed.keyword, category: seed.category })));
  });

  it("the migration is additive: it creates only the two discovery tables and alters nothing else", () => {
    const sql = readFileSync(path.resolve(__dirname, "../../supabase/migrations/0032_discovery_engine.sql"), "utf8").replace(/^--.*$/gm, "");

    expect([...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1])).toEqual(["discovery_targets", "discovery_selections"]);
    expect(sql).not.toMatch(/alter table public\.(?!discovery_)/);
    expect(sql).not.toMatch(/drop |delete from|truncate /i);
  });
});

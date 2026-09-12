import { describe, expect, it } from "vitest";

import { classifyDbError, createSchemaCircuitBreaker, isDatabaseUnavailableError, isSchemaMissingError } from "./schema-capability";

describe("isSchemaMissingError", () => {
  it("recognizes Postgres undefined_table (42P01)", () => {
    expect(isSchemaMissingError({ code: "42P01", message: "relation \"x\" does not exist" })).toBe(true);
  });

  it("recognizes Postgres undefined_column (42703)", () => {
    expect(isSchemaMissingError({ code: "42703", message: "column \"x\" does not exist" })).toBe(true);
  });

  it("recognizes PostgREST schema-cache-miss codes (PGRST205/PGRST204)", () => {
    expect(isSchemaMissingError({ code: "PGRST205" })).toBe(true);
    expect(isSchemaMissingError({ code: "PGRST204" })).toBe(true);
  });

  it("falls back to a message match when no code is present", () => {
    expect(isSchemaMissingError({ message: "Could not find the table 'shopee_listing_refresh_state' in the schema cache" })).toBe(true);
  });

  it("does not classify an unrelated error as schema-missing", () => {
    expect(isSchemaMissingError({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(false);
    expect(isSchemaMissingError(new Error("something else"))).toBe(false);
    expect(isSchemaMissingError(null)).toBe(false);
    expect(isSchemaMissingError(undefined)).toBe(false);
  });
});

describe("isDatabaseUnavailableError", () => {
  it("recognizes a thrown TypeError (fetch's own network-failure shape)", () => {
    expect(isDatabaseUnavailableError(new TypeError("fetch failed"))).toBe(true);
  });

  it("recognizes a connection-refused-style message", () => {
    expect(isDatabaseUnavailableError({ message: "connect ECONNREFUSED 127.0.0.1:5432" })).toBe(true);
  });

  it("does not classify a schema error as database-unavailable", () => {
    expect(isDatabaseUnavailableError({ code: "42P01", message: "relation does not exist" })).toBe(false);
  });
});

describe("classifyDbError", () => {
  it("prefers FEATURE_SCHEMA_MISSING over other classifications", () => {
    expect(classifyDbError({ code: "42P01" })).toBe("FEATURE_SCHEMA_MISSING");
  });

  it("classifies a network failure as DATABASE_UNAVAILABLE", () => {
    expect(classifyDbError(new TypeError("fetch failed"))).toBe("DATABASE_UNAVAILABLE");
  });

  it("never reclassifies a genuine, unrelated DB error as schema-missing — real outages stay visible", () => {
    expect(classifyDbError({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe("UNEXPECTED_DB_ERROR");
  });
});

describe("createSchemaCircuitBreaker", () => {
  it("starts closed (not confirmed missing)", () => {
    const breaker = createSchemaCircuitBreaker();

    expect(breaker.isConfirmedMissing()).toBe(false);
  });

  it("opens (confirmed missing) after observing a schema-missing error, and stays open", () => {
    const breaker = createSchemaCircuitBreaker();

    expect(breaker.observe({ code: "42P01" })).toBe(true);
    expect(breaker.isConfirmedMissing()).toBe(true);

    // A later, unrelated error observation does not reset it.
    breaker.observe({ code: "23505" });
    expect(breaker.isConfirmedMissing()).toBe(true);
  });

  it("never opens for an unrelated error", () => {
    const breaker = createSchemaCircuitBreaker();

    expect(breaker.observe({ code: "23505" })).toBe(false);
    expect(breaker.isConfirmedMissing()).toBe(false);
  });

  it("two independently constructed breakers never share state", () => {
    const a = createSchemaCircuitBreaker();
    const b = createSchemaCircuitBreaker();

    a.observe({ code: "42P01" });

    expect(a.isConfirmedMissing()).toBe(true);
    expect(b.isConfirmedMissing()).toBe(false);
  });
});

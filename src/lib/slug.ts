/**
 * Slug generation for permanent public product URLs (`/products/[slug]`,
 * not yet built).
 *
 * A product slug is generated ONCE, when the product row is first created,
 * and must never be regenerated afterward — not even when the product's name
 * later changes. See `createProduct` in src/ingestion/repository.ts, the only
 * caller today.
 */

const MAX_SLUG_BASE_LENGTH = 60;
const SLUG_SUFFIX_LENGTH = 8;

/**
 * Lowercase, ASCII letters/numbers/hyphens only: repeated separators
 * collapsed to one, leading/trailing hyphens trimmed, capped to a reasonable
 * length. NOT unique by itself — see `createProductSlug`, which is what
 * actually guarantees that.
 */
function toSlugBase(value: string): string {
  const collapsed = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  // Slicing a hyphen-separated string at a fixed length can itself leave a
  // trailing hyphen at the cut point, so trim again after truncating.
  return collapsed.slice(0, MAX_SLUG_BASE_LENGTH).replace(/-+$/g, "");
}

/** Short, URL-safe uniqueness fragment. Not a security token — its length is what makes `createProductSlug` collision-resistant, not what makes it unguessable. */
function randomSlugSuffix(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, SLUG_SUFFIX_LENGTH);
}

/**
 * A new, permanent product slug: a human-readable base derived from `name`,
 * plus a short random suffix. The suffix — not the name — is what makes the
 * result unique; two products with the same name never collide. Falls back
 * to the literal base `"product"` when `name` normalizes to nothing (e.g.
 * all-punctuation or non-ASCII input).
 */
export function createProductSlug(name: string): string {
  const base = toSlugBase(name) || "product";

  return `${base}-${randomSlugSuffix()}`;
}

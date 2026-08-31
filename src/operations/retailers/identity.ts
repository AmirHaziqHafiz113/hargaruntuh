/**
 * Deterministic retailer identity — pure hostname-to-slug derivation for
 * Promo Discovery retailer onboarding (src/operations/retailers/onboard.ts).
 *
 * Reuses the SAME slug shape as src/lib/slug.ts's toSlugBase (lowercase,
 * non-alphanumeric collapsed to a single hyphen, trimmed) rather than a
 * second, independently-maintained slugifier — but deliberately does NOT
 * reuse createProductSlug itself: that function appends a random suffix to
 * guarantee uniqueness for a name that is otherwise free text, whereas a
 * hostname is already unique on its own, and Phase 1 needs the SAME
 * hostname to always produce the SAME slug (see onboard.ts's duplicate-
 * prevention flow) — a random suffix would defeat that.
 */

const MAX_SLUG_LENGTH = 63;

function toSlugBase(value: string): string {
  const collapsed = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return collapsed.slice(0, MAX_SLUG_LENGTH).replace(/-+$/g, "");
}

/**
 * `www.harveynorman.com.my` -> `harveynorman-com-my`. Only the leading
 * `www.` label is stripped — remaining dots become hyphens like everything
 * else, so this stays a straightforward, deterministic function of the
 * hostname rather than an attempt at guessing a "pretty" brand name (which
 * would require TLD-specific knowledge this module does not have).
 */
export function deriveRetailerSlug(hostname: string): string {
  const withoutWww = hostname.replace(/^www\./, "");
  const base = toSlugBase(withoutWww);

  return base.length > 0 ? base : "retailer";
}

/**
 * The `data_sources.slug` for a retailer's (currently singular) web-crawl
 * source. Suffixed rather than reusing the marketplace slug verbatim: the
 * two rows live in different tables with independently unique `slug`
 * columns, and keeping them textually distinct makes each row's purpose
 * legible on sight in /admin/sources and in raw `data_sources` queries.
 */
export function deriveRetailerDataSourceSlug(marketplaceSlug: string): string {
  return `${marketplaceSlug}-site`;
}

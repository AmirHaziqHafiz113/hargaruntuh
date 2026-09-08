/**
 * Shared, pure card-count rule for every homepage DEAL-CARD section
 * (Trending / Price Drops / Latest) — task: "ALL homepage deal-card
 * sections should use 4 columns, 2 rows, maximum 8 visible cards per
 * section." One place this cap lives, rather than a per-section magic
 * number that could drift.
 */
export const HOMEPAGE_SECTION_MAX_CARDS = 8;

/**
 * Selects at most `HOMEPAGE_SECTION_MAX_CARDS` deals for a homepage
 * section's grid, preserving whatever order the caller's own query already
 * ranked them in (score / discount / detected_at — never re-sorted here).
 * NEVER pads the result to a fixed length — a section with fewer than 8
 * deals renders exactly what it has, with no fabricated/placeholder
 * entries (task: "If a section has fewer than 8 deals: render only the
 * available deals naturally").
 */
export function selectHomepageSectionDeals<T>(deals: T[]): T[] {
  return deals.slice(0, HOMEPAGE_SECTION_MAX_CARDS);
}

/**
 * The ONE grid class every homepage deal-card section uses — explicit
 * Tailwind breakpoints, never `grid-cols-[repeat(auto-fit,...)]` (task: "Do
 * NOT use an auto-fit rule that produces unpredictable 3/5 column layouts
 * on normal laptop widths. Use explicit responsive grid breakpoints.").
 * 2 columns on mobile (an existing usable compact layout, not a bare single
 * column), 3 on tablet, 4 from `lg` up — 4 columns x at most 2 rows given
 * HOMEPAGE_SECTION_MAX_CARDS above.
 */
export const HOMEPAGE_SECTION_GRID_CLASS = "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4";

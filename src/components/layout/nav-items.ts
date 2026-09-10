/**
 * Pure logic for the navbar's Categories dropdown (cleanup task section 1)
 * — no React, no database. Reuses the ONE canonical category list
 * (src/config/categories.ts) — never a second hardcoded taxonomy — and the
 * same localized-name fallback convention already used elsewhere in this
 * codebase (e.g. src/lib/categories/related.ts's call sites): the
 * dictionary's translated name when available, the static config name
 * otherwise (defensive only — Dictionary["categories"] always has an entry
 * for every real CategorySlug).
 */

import type { Category } from "@/types";

import type { CategoryNavItem } from "./CategoriesNavDropdown";

export interface LocalizedCategoryNames {
  [slug: string]: { name: string } | undefined;
}

/**
 * `categories` should always be src/config/categories.ts's own export — the
 * single source of truth for "what are Cheapskit's canonical categories."
 * Every item links to `/category/{slug}`, the existing public category
 * page route — never a different/second route.
 */
export function buildCategoryNavItems(categories: readonly Category[], localizedNames: LocalizedCategoryNames): CategoryNavItem[] {
  return categories.map((category) => ({
    slug: category.slug,
    name: localizedNames[category.slug]?.name ?? category.name,
    href: `/category/${category.slug}`,
  }));
}

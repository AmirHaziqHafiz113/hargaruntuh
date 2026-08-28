import type { Category, CategorySlug } from "@/types";

/**
 * `tintClass` is deliberately a LITERAL Tailwind palette pair (e.g.
 * "bg-sky-950/60 text-sky-300"), not one of this project's own semantic
 * `--color-*` tokens (canvas/surface/brand/...) — it exists purely to give
 * each category a distinct, low-effort identity color, and reusing the
 * brand/ink scale for that would just make every category look like a
 * brand or neutral surface instead. Tuned for the public site's dark theme
 * (dark, muted tint + a bright-enough text/icon color) — this file has no
 * admin consumer (only public cards/pages read `tintClass`; admin's own
 * category filters use `slug`/`name` only), so retuning these values here
 * carries no risk of changing anything in /admin.
 */
export const categories: Category[] = [
  {
    slug: "electronics",
    name: "Electronics",
    description: "Telefon, laptop, audio",
    tintClass: "bg-sky-950/60 text-sky-300",
  },
  {
    slug: "home-living",
    name: "Home & Living",
    description: "Perabot, dapur, hiasan",
    tintClass: "bg-amber-950/60 text-amber-300",
  },
  {
    slug: "beauty",
    name: "Beauty",
    description: "Skincare, makeup, wangian",
    tintClass: "bg-pink-950/60 text-pink-300",
  },
  {
    slug: "fashion",
    name: "Fashion",
    description: "Pakaian, kasut, beg",
    tintClass: "bg-violet-950/60 text-violet-300",
  },
  {
    slug: "gaming",
    name: "Gaming",
    description: "Konsol, PC, aksesori",
    tintClass: "bg-emerald-950/60 text-emerald-300",
  },
  {
    slug: "appliances",
    name: "Appliances",
    description: "Peti sejuk, mesin basuh",
    tintClass: "bg-cyan-950/60 text-cyan-300",
  },
  {
    slug: "baby-kids",
    name: "Baby & Kids",
    description: "Lampin, susu, mainan",
    tintClass: "bg-rose-950/60 text-rose-300",
  },
  {
    slug: "automotive",
    name: "Automotive",
    description: "Aksesori kereta, motor",
    tintClass: "bg-slate-800/60 text-slate-300",
  },
];

const KNOWN_CATEGORY_SLUGS = new Set<CategorySlug>(
  categories.map((category) => category.slug)
);

/** True for a slug that matches one of Cheapskit's known categories — e.g. a value read back from the database. */
export function isKnownCategorySlug(
  slug: string | null | undefined
): slug is CategorySlug {
  return slug !== null && slug !== undefined && KNOWN_CATEGORY_SLUGS.has(slug as CategorySlug);
}

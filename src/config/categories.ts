import type { Category, CategorySlug } from "@/types";

export const categories: Category[] = [
  {
    slug: "electronics",
    name: "Electronics",
    description: "Telefon, laptop, audio",
    tintClass: "bg-sky-50 text-sky-700",
  },
  {
    slug: "home-living",
    name: "Home & Living",
    description: "Perabot, dapur, hiasan",
    tintClass: "bg-amber-50 text-amber-700",
  },
  {
    slug: "beauty",
    name: "Beauty",
    description: "Skincare, makeup, wangian",
    tintClass: "bg-pink-50 text-pink-700",
  },
  {
    slug: "fashion",
    name: "Fashion",
    description: "Pakaian, kasut, beg",
    tintClass: "bg-violet-50 text-violet-700",
  },
  {
    slug: "gaming",
    name: "Gaming",
    description: "Konsol, PC, aksesori",
    tintClass: "bg-emerald-50 text-emerald-700",
  },
  {
    slug: "appliances",
    name: "Appliances",
    description: "Peti sejuk, mesin basuh",
    tintClass: "bg-cyan-50 text-cyan-700",
  },
  {
    slug: "baby-kids",
    name: "Baby & Kids",
    description: "Lampin, susu, mainan",
    tintClass: "bg-rose-50 text-rose-700",
  },
  {
    slug: "automotive",
    name: "Automotive",
    description: "Aksesori kereta, motor",
    tintClass: "bg-slate-100 text-slate-700",
  },
];

const KNOWN_CATEGORY_SLUGS = new Set<CategorySlug>(
  categories.map((category) => category.slug)
);

/** True for a slug that matches one of HargaRuntuh's known categories — e.g. a value read back from the database. */
export function isKnownCategorySlug(
  slug: string | null | undefined
): slug is CategorySlug {
  return slug !== null && slug !== undefined && KNOWN_CATEGORY_SLUGS.has(slug as CategorySlug);
}

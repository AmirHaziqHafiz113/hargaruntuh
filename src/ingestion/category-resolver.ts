/**
 * ONE shared, deterministic category resolver — used by new Shopee
 * ingestion (manual + bulk feed/API), website ingestion, Admin Add Product,
 * and Product Category Reconciliation. No DeepSeek, no Tavily, no network
 * call of any kind — pure local code plus already-stored DB facts.
 *
 * -----------------------------------------------------------------------------
 * Root cause this replaces (production investigation)
 * -----------------------------------------------------------------------------
 * The previous mapper (adapters/shopee-my/category-map.ts's
 * `mapShopeeCategoryToSlug`) was designed to normalize a CATEGORY LABEL
 * ("Home Appliances", "Electronics") into a Cheapskit slug — its 8 regexes
 * match category-taxonomy words, not product names. `src/shopee/analyze.ts`
 * and the old `category-backfill.ts` were both calling it against product
 * TITLES ("Toshiba QLED TV", "Khind Table Fan") instead, where none of
 * "electronic|phone|laptop|gadget|computer|handphone" etc. ever appear —
 * hence 71/71 unmatched in production. This module fixes that by having a
 * SEPARATE, purpose-built title classifier (`classifyProductTitleCategory`)
 * covering real Malaysia e-commerce product families, while keeping the
 * original label-normalization logic (`normalizeSourceCategoryLabel`,
 * renamed/expanded here) for the cases that actually have a genuine source
 * category LABEL (Shopee's bulk feed `category` column / affiliate API
 * `productCatId` — see adapters/shopee-my/feed/mapping.ts and
 * providers/shopee-affiliate-open-api/mapping.ts, both real, currently-used
 * signals this audit confirmed exist).
 *
 * -----------------------------------------------------------------------------
 * Resolution priority (task's own spec)
 * -----------------------------------------------------------------------------
 *   A. Existing valid products.category_id -> keep it, never overwrite.
 *      (Enforced by CALLERS via `category_id IS NULL` filters — this module
 *      has no DB access and never sees an already-categorized row.)
 *   B. Explicit canonical categorySlug from trusted ingestion/admin input
 *      -> use it directly.
 *   C. Stored source category/category path -> normalizeSourceCategoryLabel.
 *   D. Deterministic product-title classification -> classifyProductTitleCategory.
 *   E. No confident match -> null. Never a blind "Other"/default category.
 */

import { categories, isKnownCategorySlug } from "@/config/categories";
import type { CategorySlug } from "@/types";

// -----------------------------------------------------------------------------
// C. Source category LABEL normalization (a breadcrumb/category name, not a
// product title) — e.g. Shopee's bulk feed `category` column, or the
// affiliate API's `productCatId`. Also accepts an already-canonical slug
// verbatim, in case a provider already speaks Cheapskit's own vocabulary.
// -----------------------------------------------------------------------------

const SOURCE_LABEL_KEYWORD_MAP: ReadonlyArray<readonly [RegExp, CategorySlug]> = [
  [/electronic|phone|mobile|gadget|laptop|computer|handphone|tv & home audio|tv and home audio|camera/i, "electronics"],
  [/gaming|\bgame\b|console/i, "gaming"],
  [/appliance/i, "appliances"],
  [/home|living|furniture|kitchen|dapur/i, "home-living"],
  [/beauty|skincare|makeup|cosmetic|health/i, "beauty"],
  [/fashion|cloth|apparel|shoe|bag|watch|jewel/i, "fashion"],
  [/\bbaby\b|\bkids?\b|\btoy\b/i, "baby-kids"],
  [/automotive|\bcar\b|\bmotor(cycle)?\b/i, "automotive"],
];

/**
 * Normalizes a raw source-supplied category LABEL/breadcrumb into a
 * Cheapskit `CategorySlug`, or `undefined` when it cannot be confidently
 * mapped. Tries an exact match against Cheapskit's own known slugs first,
 * then falls back to keyword matching. Never guesses past what the keyword
 * table actually covers.
 */
export function normalizeSourceCategoryLabel(raw: string | undefined | null): CategorySlug | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }

  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  if (isKnownCategorySlug(trimmed)) {
    return trimmed;
  }

  return SOURCE_LABEL_KEYWORD_MAP.find(([pattern]) => pattern.test(trimmed))?.[1];
}

// -----------------------------------------------------------------------------
// D. Deterministic product-TITLE classification.
// -----------------------------------------------------------------------------

interface TitleFamilyRule {
  slug: CategorySlug;
  /** Any match qualifies this rule. */
  include: RegExp;
  /** Any match on the SAME title disqualifies this rule — checked before `include` is trusted (task section 6: exact phrases/accessories must not be misclassified as the parent appliance). */
  exclude?: RegExp;
}

/**
 * Ordered, most-specific-first. The first rule whose `include` matches (and
 * whose `exclude`, if any, does NOT match) wins — later, more generic rules
 * never override an earlier specific one for the same title.
 *
 * Every slug used here is one of the 8 REAL Cheapskit categories
 * (src/config/categories.ts) — electronics, gaming, home-living, beauty,
 * fashion, baby-kids, automotive, appliances. No invented category. TVs,
 * computers, mobile devices and generic audio all fold into "electronics"
 * (its own seed description already reads "Telefon, laptop, audio");
 * kitchen/cooking appliances fold into "home-living" ("Perabot, dapur,
 * hiasan" — dapur = kitchen); major/white-goods appliances fold into
 * "appliances" ("Peti sejuk, mesin basuh" — fridge, washing machine).
 *
 * Brand names are deliberately NEVER used as a standalone signal (task:
 * "Samsung can be phone, TV, appliance, SSD, etc... product-family evidence
 * should dominate brand") — the few brand-looking tokens below (Razer
 * product LINE names like "Barracuda"/"BlackWidow"/"Seiren") are proprietary
 * MODEL names that themselves uniquely denote a specific peripheral type,
 * not a brand-only guess.
 */
const TITLE_FAMILY_RULES: TitleFamilyRule[] = [
  // --- TV / entertainment -> electronics ---
  {
    slug: "electronics",
    include: /\b(qled|oled|q-?led|mini[\s-]?led|\d+["”]?\s*(uhd|4k|smart\s*tv|tv\b)|\btelevision\b|\bsmart\s*tv\b|\btv\b|\bprojector\b)\b/i,
    exclude: /\btv\s*(cabinet|stand|console|unit|rack|bracket|wall\s*mount|box|remote)\b|\b(cabinet|bracket|wall\s*mount)\s*(for\s*)?tv\b/i,
  },

  // --- Gaming peripherals -> gaming (checked BEFORE generic computing/audio
  // rules below, since a title like "Gaming Headset" or "Razer BlackShark"
  // would otherwise also match the generic "headset"/"headphone" rule). ---
  {
    slug: "gaming",
    include:
      /\bgaming\s*(headset|keyboard|mouse|mic|microphone|chair|monitor|laptop|pc|console)\b|\bmechanical\s*(gaming\s*)?keyboard\b|\bgame\s*console\b|\bgame\s*controller\b|\bjoystick\b|\bps5\b|\bps4\b|\bxbox\b|nintendo\s*switch|\bbarracuda\b|\bblackwidow\b|\bblackshark\b|\bkraken\b|\bdeathadder\b|\bseiren\b|\bviper\b(\s*mini)?/i,
  },

  // --- Computing -> electronics ---
  {
    slug: "electronics",
    include:
      /\blaptop\b|\bnotebook\b|\bultrabook\b|\bchromebook\b|\bvivobook\b|\bthinkpad\b|\bmacbook\b|\bdesktop\s*pc\b|\ball[\s-]?in[\s-]?one\s*pc\b|\bssd\b|\bhdd\b|\bnvme\b|\b\d+\s*gb\s*ram\b|\bram\b|\bmonitor\b|\bkeyboard\b|\bmouse\b|\bwebcam\b|\bprinter\b|\brouter\b|\bmodem\b|\bmesh\s*wifi\b|\bpower\s*bank\b|\bpowerbank\b|\bcharger\b|usb[\s-]?c\b|\bcable\b|\bhard\s*disk\b/i,
    exclude: /\bmonitor\s*arm\b|\bmouse\s*pad\b|\bmousepad\b|\bkeyboard\s*(cover|skin)\b|\blaptop\s*(bag|sleeve|case|cover|stand)\b/i,
  },

  // --- Generic audio (non-gaming) -> electronics ---
  {
    slug: "electronics",
    include: /\bheadphone(s)?\b|\bheadset\b|\bearbuds?\b|\bearphone(s)?\b|\bspeaker\b|\bsoundbar\b|\bmicrophone\b|\bmic\b/i,
  },

  // --- Mobile / accessories -> electronics ---
  {
    slug: "electronics",
    include: /\bsmartphone\b|\bhandphone\b|\biphone\b|\bgalaxy\s*(s|a|note|z)\d|\btablet\b|\bipad\b|\bphone\s*case\b|\bscreen\s*protector\b/i,
  },

  // --- Major home appliances / white goods -> appliances ---
  {
    slug: "appliances",
    include:
      /\brefrigerator\b|\bfridge\b|\bfreezer\b|\bwashing\s*machine\b|\bwasher\b|\btop\s*load(er)?\b|\bfront\s*load(er)?\b|\bdryer\b|\btumble\s*dryer\b|\bvacuum\b|\bair\s*purifier\b|\bpurifier\b|\bplasmacluster\b|\b(table|stand|ceiling|tower|pedestal|box|wall|exhaust)?\s*fan\b|\bair\s*cond(itioner)?\b|\baircon\b|\bwater\s*heater\b|\bdehumidifier\b/i,
    exclude: /\breplacement\b|\bspare\s*part\b|\bcover\b(?!\s*fan)|\bdust\s*cover\b|\bfor\s*(fridge|washer|washing\s*machine|dryer|vacuum)\b/i,
  },

  // --- Kitchen / cooking appliances -> home-living ---
  {
    slug: "home-living",
    include:
      /\bgas\s*cooker\b|\bgas\s*stove\b|\bgas\s*burner\b|\bhob\b|\binduction\s*cooker\b|\bdual\s*fuel\b|\bcooktop\b|\boven\b|\bmicrowave\b|\bair\s*fryer\b|\bblender\b|\brice\s*cooker\b|\bkettle\b|\btoaster\b|\bjuicer\b|\bmixer\b|\bmulticooker\b|\bslow\s*cooker\b|\bcoffee\s*maker\b/i,
    exclude: /\breplacement\b|\bspare\s*part\b|\bcover\b/i,
  },

  // --- Beauty / personal care -> beauty ---
  {
    slug: "beauty",
    include: /\bskincare\b|\bmakeup\b|\bcosmetic\b|\bperfume\b|\bfragrance\b|\bhair\s*dryer\b|\bhair\s*straightener\b|\bshaver\b|\btrimmer\b|\bserum\b|\bmoisturi[sz]er\b|\blipstick\b/i,
  },

  // --- Fashion (only clear apparel/accessory terms) -> fashion ---
  {
    slug: "fashion",
    include: /\bt[\s-]?shirt\b|\bdress\b|\bjeans\b|\bjacket\b|\bsneakers?\b|\bshoes?\b|\bhandbag\b|\bsandals?\b|\bblouse\b|\bskirt\b/i,
  },

  // --- Baby & Kids -> baby-kids ---
  {
    slug: "baby-kids",
    include: /\bdiaper(s)?\b|\bbaby\b|\binfant\b|\bstroller\b|\btoy(s)?\b/i,
  },

  // --- Automotive -> automotive ---
  {
    slug: "automotive",
    include: /\bdash\s*cam(era)?\b|\bdashcam\b|\bmotorcycle\b|\bcar\s*(accessory|seat\s*cover)\b|\btyre(s)?\b|\btire(s)?\b/i,
  },
];

/** Lowercases, collapses whitespace/hyphens/punctuation noise the rules above already tolerate via `\s*`/word-boundary patterns — a light touch since the regexes are already written to be resilient to hyphens, quotes and mixed case directly. */
function normalizeTitle(title: string): string {
  return title.trim().toLowerCase();
}

/**
 * Deterministic product-family classification from a product TITLE alone —
 * no brand-only guessing, no network call. Returns `undefined` when no rule
 * confidently matches (never a blind default category).
 */
export function classifyProductTitleCategory(title: string): CategorySlug | undefined {
  if (!title || title.trim().length === 0) {
    return undefined;
  }

  const normalized = normalizeTitle(title);

  for (const rule of TITLE_FAMILY_RULES) {
    if (!rule.include.test(normalized)) {
      continue;
    }

    if (rule.exclude && rule.exclude.test(normalized)) {
      continue;
    }

    return rule.slug;
  }

  return undefined;
}

// -----------------------------------------------------------------------------
// Combined resolver
// -----------------------------------------------------------------------------

export type CategoryResolutionSource = "existing" | "explicit" | "source-category" | "title-rule" | "none";

export interface CategoryResolution {
  slug: CategorySlug | null;
  source: CategoryResolutionSource;
}

export interface ResolveCanonicalProductCategoryInput {
  /** Priority A — an already-stored, valid category on the product. Never overwritten; passing this always short-circuits to it. */
  existingCategorySlug?: string | null;
  /** Priority B — an explicit, trusted categorySlug already supplied by ingestion/admin input (e.g. NormalizedListing.categorySlug, or an admin's dropdown selection). */
  explicitCategorySlug?: string | null;
  /** Priority C — a raw source category label/breadcrumb/id, when the source actually provides one (e.g. Shopee bulk feed `category`, affiliate API `productCatId`). */
  sourceCategoryLabel?: string | null;
  /** Priority D — the product/listing title, used only once A/B/C found nothing. */
  title?: string | null;
}

/**
 * The ONE shared entry point every ingestion/admin/reconciliation path
 * should call. Pure, synchronous, no DB access, no network call — callers
 * own loading `existingCategorySlug` (so a `category_id IS NOT NULL` row is
 * simply never passed in for reconsideration) and turning the returned slug
 * into a `category_id` via their own `loadCategoryIds()` map.
 */
export function resolveCanonicalProductCategory(input: ResolveCanonicalProductCategoryInput): CategoryResolution {
  if (input.existingCategorySlug && isKnownCategorySlug(input.existingCategorySlug)) {
    return { slug: input.existingCategorySlug, source: "existing" };
  }

  if (input.explicitCategorySlug && isKnownCategorySlug(input.explicitCategorySlug)) {
    return { slug: input.explicitCategorySlug, source: "explicit" };
  }

  const fromSourceLabel = normalizeSourceCategoryLabel(input.sourceCategoryLabel);

  if (fromSourceLabel) {
    return { slug: fromSourceLabel, source: "source-category" };
  }

  const fromTitle = input.title ? classifyProductTitleCategory(input.title) : undefined;

  if (fromTitle) {
    return { slug: fromTitle, source: "title-rule" };
  }

  return { slug: null, source: "none" };
}

/** Display name for a resolved slug, for admin-facing reporting — never fabricated, reads straight from the real taxonomy (src/config/categories.ts). */
export function categoryNameForSlug(slug: CategorySlug): string {
  return categories.find((category) => category.slug === slug)?.name ?? slug;
}

// -----------------------------------------------------------------------------
// Evidence-based classification for an EXISTING, already-persisted product —
// shared by the full-catalogue reconciliation (category-backfill.ts) and any
// targeted, batch-scoped reconciliation (e.g. after a Shopee file-import
// batch) — one definition of "how do we classify a product we already have
// in the DB," never two.
// -----------------------------------------------------------------------------

export type ProductEvidenceMatchSource = "product-name" | "brand-name" | "listing-title";

export interface ProductEvidenceInput {
  name: string;
  brand?: string | null;
  /** Each listing's own (often longer, more descriptive Shopee SEO) title — supplementary evidence, tried last. */
  listingTitles?: string[];
}

export interface ProductEvidenceMatch {
  slug: CategorySlug;
  source: ProductEvidenceMatchSource;
}

/**
 * Tries the product's own name first (the canonical, curated title), then a
 * brand-prefixed variant (occasionally carries a family word the bare name
 * doesn't — e.g. brand "Toshiba" + name "QLED VIDA TV 75"), then each
 * listing's own title. First confident match wins; returns null when
 * nothing does. Brand is NEVER tried alone — only ever concatenated with
 * the product name, so a bare brand can never become the sole evidence for
 * a match (task section 4).
 */
export function classifyFromProductEvidence(product: ProductEvidenceInput): ProductEvidenceMatch | null {
  const byName = classifyProductTitleCategory(product.name);

  if (byName) {
    return { slug: byName, source: "product-name" };
  }

  if (product.brand) {
    const byBrandedName = classifyProductTitleCategory(`${product.brand} ${product.name}`);

    if (byBrandedName) {
      return { slug: byBrandedName, source: "brand-name" };
    }
  }

  for (const listingTitle of product.listingTitles ?? []) {
    const byListingTitle = classifyProductTitleCategory(listingTitle);

    if (byListingTitle) {
      return { slug: byListingTitle, source: "listing-title" };
    }
  }

  return null;
}

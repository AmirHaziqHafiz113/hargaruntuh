/**
 * Deterministic Shopee product-title → identity extraction (task Part B
 * section 7: "Before market comparison, derive a stable product identity").
 *
 * Pure, dependency-free. Uses a small curated brand list + structural
 * heuristics — never invents a brand/model that isn't actually present in
 * the title. DeepSeek is deliberately NOT used here: the task explicitly
 * frames AI-assisted title normalization as optional ("DeepSeek may help
 * normalize... but must not invent identifiers"), and a second AI call
 * adds a new failure surface for a marginal accuracy gain over a
 * deterministic parse of a marketplace title — this module intentionally
 * stays deterministic-only for now. A future revision could layer a
 * DeepSeek normalization pass on TOP of this (never instead of it) without
 * changing this module's contract.
 *
 * Confidence:
 *   HIGH   — a known brand AND a plausible, boundedly-short model token
 *            were both found.
 *   MEDIUM — a known brand was found but the "model" text is long/noisy
 *            (low confidence in exactly which words are the model).
 *   LOW    — no known brand recognised at all — task section 7:
 *            "If model confidence is low: MARKET_MATCH_UNCERTAIN. Do not
 *            compare unrelated products." Callers must treat LOW as "do
 *            not attempt a market comparison".
 */

const MAX_MODEL_TOKENS = 6;
const MAX_HIGH_CONFIDENCE_MODEL_LENGTH = 40;

/**
 * A small, explicitly-extensible seed list of brands common in Malaysian
 * Shopee electronics/appliance listings — NOT exhaustive. Extending this
 * list only ever IMPROVES identification confidence for more products; it
 * never needs to be complete for this module to behave safely (an
 * unrecognised brand simply yields LOW confidence, never a wrong guess).
 */
const KNOWN_BRANDS = [
  "razer",
  "logitech",
  "samsung",
  "apple",
  "xiaomi",
  "redmi",
  "sony",
  "asus",
  "lenovo",
  "hp",
  "dell",
  "acer",
  "huawei",
  "honor",
  "oppo",
  "vivo",
  "realme",
  "jbl",
  "anker",
  "haier",
  "panasonic",
  "lg",
  "philips",
  "nintendo",
  "microsoft",
  "corsair",
  "steelseries",
  "hyperx",
  "redragon",
  "rexus",
  "midea",
  "sharp",
  "toshiba",
  "electrolux",
  "dyson",
  "bosch",
  "tefal",
  "cosway",
  "garmin",
  "fitbit",
  "bose",
  "beats",
  "google",
  "nokia",
  "oneplus",
  "tcl",
  "hisense",
  "reaim",
] as const;

/** Marketing noise stripped before model extraction — never removes brand/model text itself, only common marketplace-listing filler. */
const NOISE_WORDS = [
  "original",
  "originals",
  "warranty",
  "malaysia",
  "ready stock",
  "readystock",
  "murah",
  "promo",
  "free gift",
  "freegift",
  "official",
  "local seller",
  "100% original",
  "garansi",
  "garansi resmi",
  "new",
  "sealed",
  "authentic",
  "genuine",
  "cod",
];

const STOPWORD_BOUNDARY_PATTERN = new RegExp(
  `\\b(${NOISE_WORDS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
  "i"
);

export type ProductIdentityConfidence = "HIGH" | "MEDIUM" | "LOW";

export interface ShopeeProductIdentity {
  brand: string | null;
  model: string | null;
  variant: string | null;
  /** Normalized `${brand} ${model}`, lowercased and trimmed — the string used for matching against existing Cheapskit data. Empty when brand could not be recognised. */
  searchName: string;
  confidence: ProductIdentityConfidence;
}

const VARIANT_COLOR_WORDS = ["black", "white", "red", "blue", "green", "silver", "gold", "grey", "gray", "pink", "purple", "yellow", "orange"];

function findVariant(title: string): string | null {
  const lower = title.toLowerCase();

  for (const color of VARIANT_COLOR_WORDS) {
    if (new RegExp(`\\b${color}\\b`, "i").test(lower)) {
      return color;
    }
  }

  return null;
}

/**
 * Extracts `{brand, model, variant, searchName, confidence}` from a raw
 * Shopee listing title. Never throws; a title with no recognisable brand
 * simply returns `confidence: "LOW"` with `brand`/`model` both null.
 */
export function extractShopeeProductIdentity(rawTitle: string): ShopeeProductIdentity {
  const title = typeof rawTitle === "string" ? rawTitle.trim() : "";

  if (title.length === 0) {
    return { brand: null, model: null, variant: null, searchName: "", confidence: "LOW" };
  }

  const lower = title.toLowerCase();
  const brandMatch = KNOWN_BRANDS.find((brand) => new RegExp(`\\b${brand}\\b`, "i").test(lower));

  if (!brandMatch) {
    return { brand: null, model: null, variant: null, searchName: "", confidence: "LOW" };
  }

  const brand = brandMatch;
  const brandIndex = lower.indexOf(brand);
  const afterBrand = title.slice(brandIndex + brand.length);

  // Model text runs from right after the brand up to the first marketing
  // noise word or a hard punctuation boundary ("|", "(", "-", "/"), bounded
  // to a small number of tokens so a long, noisy tail never gets treated
  // as part of the model.
  const stopwordBoundary = STOPWORD_BOUNDARY_PATTERN.exec(afterBrand);
  const punctuationBoundary = /[|(/]/.exec(afterBrand);

  const cutIndexCandidates = [stopwordBoundary?.index, punctuationBoundary?.index].filter(
    (index): index is number => typeof index === "number"
  );
  const cutIndex = cutIndexCandidates.length > 0 ? Math.min(...cutIndexCandidates) : afterBrand.length;

  const modelRaw = afterBrand.slice(0, cutIndex).trim();
  const modelTokens = modelRaw.split(/\s+/).filter(Boolean).slice(0, MAX_MODEL_TOKENS);
  const model = modelTokens.length > 0 ? modelTokens.join(" ") : null;

  const variant = findVariant(title);
  const searchName = `${brand} ${model ?? ""}`.trim().toLowerCase();

  const confidence: ProductIdentityConfidence =
    model !== null && model.length <= MAX_HIGH_CONFIDENCE_MODEL_LENGTH && modelTokens.length <= MAX_MODEL_TOKENS ? "HIGH" : "MEDIUM";

  return { brand, model, variant, searchName, confidence };
}

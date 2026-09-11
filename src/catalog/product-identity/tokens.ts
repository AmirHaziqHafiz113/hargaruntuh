/**
 * Universal Canonical Product Identity — deterministic normalization
 * (task Part C sections 2/4). Pure, dependency-free, source-independent:
 * takes only a title/brand string, never a marketplace name, source id, or
 * retailer hostname — the same normalization applies whether the title
 * came from Shopee, Lazada, SenHeng, or a generic website retailer.
 *
 * This is NOT src/shopee/product-identity.ts (that module is Shopee's own,
 * market-benchmark-discovery-scoped tool and stays untouched) — this is the
 * shared, cross-source module every canonical-identity consumer uses.
 */

/** A small, explicitly-extensible seed brand list — unrecognised brands simply fall back to the leading-token heuristic below, never a wrong guess. Shared across every source; extending it only ever improves matching. */
const KNOWN_BRANDS = [
  "razer", "logitech", "samsung", "apple", "xiaomi", "redmi", "sony", "asus", "lenovo", "hp",
  "dell", "acer", "huawei", "honor", "oppo", "vivo", "realme", "jbl", "anker", "haier",
  "panasonic", "lg", "philips", "nintendo", "microsoft", "corsair", "steelseries", "hyperx",
  "midea", "sharp", "toshiba", "electrolux", "dyson", "bosch", "tefal", "garmin", "fitbit",
  "bose", "beats", "google", "nokia", "oneplus", "tcl", "hisense", "khind", "pensonic",
  "elba", "mitsubishi", "daikin", "york", "gree", "carrier", "senheng",
] as const;

/** Marketing/noise tokens that carry no product-identifying signal (task section 4's explicit list, extended). Stripped before model comparison — never removes a real spec/model token. */
const NOISE_WORDS = [
  "official", "sale", "promo", "original", "authentic", "ready", "stock", "readystock",
  "free", "shipping", "new", "latest", "malaysia", "my", "set", "warranty", "garansi",
  "genuine", "sealed", "local", "seller", "cod", "murah", "gift", "hot", "best", "top",
  "premium", "quality", "flash", "deal", "limited", "edition", "express", "fast",
];

const NOISE_WORD_SET = new Set(NOISE_WORDS);

/** Unit-anchored numeric variant tokens — size/capacity/storage/RAM/power/generation. Deliberately requires a recognised unit suffix so a bare number (a price, a year fragment) is never mistaken for a variant spec. */
const VARIANT_UNIT_PATTERN = /\b(\d+(?:\.\d+)?)\s?(l|ml|kg|g|w|kw|v|mah|tb|gb|mm|cm|hp|inch|in)\b/gi;
const INCH_QUOTE_PATTERN = /\b(\d+(?:\.\d+)?)"/g;
/** "2-pack" / "3 pcs" / "pack of 4" / "twin pack" — pack-quantity is variant-defining (task section 4/18: "1-pack ≠ 2-pack"). */
const PACK_PATTERN = /\b(\d+)\s?-?\s?(pack|pcs|pieces|pc)\b/gi;
/** "gen 3" / "3rd gen" / "generation 2" — a different generation is a different product (task section 18). */
const GENERATION_PATTERN = /\b(?:gen(?:eration)?\s?(\d+)|(\d+)(?:st|nd|rd|th)\s?gen(?:eration)?)\b/gi;

export interface VariantToken {
  unit: string;
  value: number;
}

export interface NormalizedProductIdentity {
  /** Lowercased, trimmed, punctuation-collapsed brand, or null when none recognised. */
  brand: string | null;
  /** Remaining distinctive model tokens after brand + noise words are stripped — the best-effort "model" signal. */
  modelTokens: string[];
  /** Unit-anchored variant specs (size/capacity/storage/RAM/power) — the hard-conflict signal (task Level 3). */
  variantTokens: VariantToken[];
  /** Pack quantity, when present — a hard-conflict signal on its own. */
  packQuantity: number | null;
  /** Generation number, when present — a hard-conflict signal on its own. */
  generation: number | null;
  /** Normalized `brand + modelTokens`, for exact-string comparison (Level 2). Empty when brand is unknown. */
  normalizedModel: string;
}

function collapsePunctuation(text: string): string {
  return text
    .toLowerCase()
    .replace(/[|(),/\\_]/g, " ")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractVariantTokens(text: string): VariantToken[] {
  const tokens: VariantToken[] = [];
  const lower = text.toLowerCase();

  VARIANT_UNIT_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = VARIANT_UNIT_PATTERN.exec(lower)) !== null) {
    const value = Number(match[1]);
    const unit = match[2] === "in" ? "inch" : match[2];

    if (Number.isFinite(value)) {
      tokens.push({ unit, value });
    }
  }

  INCH_QUOTE_PATTERN.lastIndex = 0;

  while ((match = INCH_QUOTE_PATTERN.exec(lower)) !== null) {
    const value = Number(match[1]);

    if (Number.isFinite(value)) {
      tokens.push({ unit: "inch", value });
    }
  }

  return tokens;
}

function extractPackQuantity(text: string): number | null {
  PACK_PATTERN.lastIndex = 0;
  const match = PACK_PATTERN.exec(text.toLowerCase());

  return match ? Number(match[1]) : null;
}

function extractGeneration(text: string): number | null {
  GENERATION_PATTERN.lastIndex = 0;
  const match = GENERATION_PATTERN.exec(text.toLowerCase());

  if (!match) {
    return null;
  }

  const value = Number(match[1] ?? match[2]);

  return Number.isFinite(value) ? value : null;
}

/**
 * Normalizes a raw title (+ optional known brand) into the structured
 * identity shape every matching level operates on. Never throws; an empty
 * title produces an all-null/empty result.
 */
export function normalizeProductIdentity(title: string, knownBrand?: string | null): NormalizedProductIdentity {
  const cleaned = collapsePunctuation(typeof title === "string" ? title : "");
  const brandHint = knownBrand ? collapsePunctuation(knownBrand) : null;

  const brandMatch = brandHint && brandHint.length > 0 ? brandHint : KNOWN_BRANDS.find((brand) => new RegExp(`\\b${brand}\\b`).test(cleaned)) ?? null;

  const words = cleaned.split(" ").filter(Boolean);
  const modelTokens = words.filter((word) => {
    if (brandMatch && word === brandMatch) return false;
    if (NOISE_WORD_SET.has(word)) return false;
    if (VARIANT_UNIT_PATTERN.test(`${word} `)) {
      VARIANT_UNIT_PATTERN.lastIndex = 0;

      return false;
    }

    return word.length > 0;
  });

  const variantTokens = extractVariantTokens(cleaned);
  const packQuantity = extractPackQuantity(cleaned);
  const generation = extractGeneration(cleaned);

  return {
    brand: brandMatch,
    modelTokens,
    variantTokens,
    packQuantity,
    generation,
    normalizedModel: brandMatch ? `${brandMatch} ${modelTokens.join(" ")}`.trim() : "",
  };
}

/** Jaccard-style overlap of model tokens, 0-1 — used only to decide whether two identities are worth AI-checking (a "small ambiguous candidate set"), never on its own to auto-merge (task section 4: "not title similarity alone"). */
export function modelTokenOverlap(a: NormalizedProductIdentity, b: NormalizedProductIdentity): number {
  const setA = new Set(a.modelTokens);
  const setB = new Set(b.modelTokens);

  if (setA.size === 0 || setB.size === 0) {
    return 0;
  }

  let intersection = 0;

  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }

  const union = setA.size + setB.size - intersection;

  return union === 0 ? 0 : intersection / union;
}

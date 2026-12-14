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
  "dessini",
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
  /**
   * DISCOVERY eligibility — a SEPARATE concept from `confidence` (production
   * bug fix: "KNOWN_BRANDS must not become a whitelist for market
   * discovery"). `confidence` answers "how strongly do we trust this
   * identity"; `discoveryEligible` answers a narrower, cheaper question:
   * "does this title carry enough distinctive content to justify a BOUNDED
   * market-discovery search at all" — true whenever a known brand was
   * recognised (trivially — see KNOWN_BRANDS above), but ALSO true for an
   * unrecognised brand whose title still carries a real product-identifying
   * signal (a brand-like leading token, or a model/spec-like token — see
   * this module's own discovery-eligibility doc below). Never upgrades
   * `confidence` itself — an unknown-brand title stays `confidence: "LOW"`
   * regardless of `discoveryEligible`, and final evidence acceptance still
   * runs through retail-matching.ts's own strict, unchanged pipeline.
   */
  discoveryEligible: boolean;
  /**
   * Best-effort, UNVERIFIED possible brand/manufacturer token — populated
   * ONLY when `brand` (the curated, confidence-bearing field) is null AND
   * `discoveryEligible` is true. Never asserted as confirmed identity —
   * used only to build a market-discovery search query and as a
   * deterministic text-match anchor for candidate acceptance
   * (retail-matching.ts's classifyIdentityConfidence, unchanged), which
   * already requires a candidate's OWN title to independently contain this
   * exact token before it can ever be accepted — a guess here can only
   * ever narrow evidence, never fabricate it.
   */
  possibleBrand: string | null;
  /**
   * Best-effort, UNVERIFIED remaining distinctive title tokens (the
   * product-family/model/spec words after `possibleBrand`) — populated
   * alongside it, for the SAME discovery-only purpose (task section 3:
   * "product-family terms... material/variant/capacity tokens"). Never
   * treated as a confirmed `model`.
   */
  possibleModel: string | null;
  /**
   * The ONE explicit manufacturer model code genuinely present in the FULL title (e.g. "AHXP18YMD", "WH-1000XM6",
   * "SM-S938B"), read from the whole title — not from the length-capped `model` phrase, which can cut a trailing code
   * off. Null when the title has no such token, or has several different ones (ambiguous: nothing is guessed).
   */
  modelNumber: string | null;
}

/**
 * Marketing-only filler words that carry NO product-identifying signal on
 * their own (production bug fix, task section 2's "NOT GOOD ENOUGH"
 * examples: "Special Offer", "Best Product", "New Arrival") — a title
 * consisting only of these must never be treated as distinctive enough for
 * a market-discovery search, however many such words it has. Deliberately
 * separate from NOISE_WORDS above (which strips COSMETIC noise from an
 * ALREADY-recognised brand's model text) — this instead answers "is there
 * any real content here at all," and is reused (never duplicated) alongside
 * NOISE_WORDS for that purpose.
 */
const GENERIC_FILLER_WORDS = new Set([
  ...NOISE_WORDS.flatMap((word) => word.split(/\s+/)),
  "special",
  "offer",
  "offers",
  "best",
  "product",
  "products",
  "generic",
  "arrival",
  "arrivals",
  "promotion",
  "sale",
  "deal",
  "deals",
  "item",
  "items",
  "quality",
  "premium",
  "top",
  "hot",
  "trending",
  "popular",
  "recommended",
  "choice",
  "selection",
  "great",
  "good",
  "cheap",
  "affordable",
  "value",
  "bundle",
  "set",
  "package",
  "limited",
  "edition",
  "for",
  "with",
  "and",
  "the",
  "of",
]);

/** Bounded — a title needs at least this many real, non-filler tokens before it's even considered for discovery eligibility at all. */
const MIN_DISTINCTIVE_TOKENS = 2;

function isDistinctiveTitleToken(token: string): boolean {
  return token.length >= 2 && !GENERIC_FILLER_WORDS.has(token.toLowerCase());
}

/**
 * Common ALL-CAPS acronyms that appear constantly in commodity/generic
 * listings ("Generic USB Cable 1m") and must never, on their own, be
 * mistaken for a brand-like leading token — none of these identify a
 * SPECIFIC product on their own the way "DESSINI"/"NOVATEQ"/"ACME" do.
 */
const GENERIC_ACRONYMS = new Set(["usb", "led", "lcd", "hdmi", "wifi", "gps", "tv", "dvd", "cd", "ac", "dc", "fm", "am", "hd"]);

/** True for a token that looks like a brand name written the way Malaysian Shopee listings commonly lead with one — e.g. "DESSINI", "NOVATEQ", "ACME" — even when it isn't in the curated KNOWN_BRANDS list. Never a generic acronym (see GENERIC_ACRONYMS). */
function looksLikeAllCapsBrandToken(token: string): boolean {
  const letters = token.replace(/[^a-zA-Z]/g, "");

  if (letters.length < 2 || GENERIC_ACRONYMS.has(letters.toLowerCase())) {
    return false;
  }

  return letters === letters.toUpperCase() && letters !== letters.toLowerCase();
}

/** A number paired with a recognised capacity/spec unit (task examples: "2L", "1200W", "5L") — deliberately NOT a bare "1m"-style token, which is too generic (a plain length in meters says nothing distinctive about a typical cable/cord). */
const SPEC_TOKEN_PATTERN = /^\d+(\.\d+)?(l|ml|kg|g|w|kw|v|mah|tb|gb|mm|cm|hp|inch)$/i;

/** True for a token that looks like a genuine model/spec code — either a recognised unit-anchored spec ("2L", "1200W") or an alphanumeric code with letters leading into digits ("X200", "DS-G01"). */
function looksLikeModelToken(token: string): boolean {
  if (SPEC_TOKEN_PATTERN.test(token)) {
    return true;
  }

  return /^[a-z][a-z0-9-]*\d/i.test(token);
}

/**
 * Best-effort DISCOVERY-eligibility assessment for a title with no
 * recognised KNOWN_BRANDS match — never claims real identity confidence
 * (see ShopeeProductIdentity's own doc for why this is a separate concept).
 * Requires BOTH a real spread of distinctive (non-filler) tokens AND at
 * least one token that plausibly looks like a brand name or a model/spec
 * code — a title made ENTIRELY of generic descriptive words (no proper-
 * noun-like lead, no model/spec token) is deliberately still ruled
 * ineligible, even with several distinctive-looking words, matching the
 * task's own "Wireless Gaming Headset with Mic Noise Cancelling"-shaped
 * non-example.
 */
function assessDiscoveryEligibility(title: string): { eligible: boolean; possibleBrand: string | null; possibleModel: string | null } {
  const tokens = title.split(/\s+/).filter(Boolean);
  const distinctiveTokens = tokens.filter(isDistinctiveTitleToken);

  if (distinctiveTokens.length < MIN_DISTINCTIVE_TOKENS) {
    return { eligible: false, possibleBrand: null, possibleModel: null };
  }

  const hasBrandLikeLead = looksLikeAllCapsBrandToken(distinctiveTokens[0]);
  const hasModelLikeToken = distinctiveTokens.some(looksLikeModelToken);

  if (!hasBrandLikeLead && !hasModelLikeToken) {
    return { eligible: false, possibleBrand: null, possibleModel: null };
  }

  const possibleBrand = distinctiveTokens[0];
  const remainingTokens = distinctiveTokens.slice(1, 1 + MAX_MODEL_TOKENS);
  const possibleModel = remainingTokens.length > 0 ? remainingTokens.join(" ") : null;

  return { eligible: true, possibleBrand, possibleModel };
}

/** Connectivity/panel/standard labels that look like codes ("WiFi6", "Bluetooth5", "DDR5") but identify no specific product. */
const GENERIC_STANDARD_CODE = /^(wifi|bluetooth|usb|usbc|hdmi|ddr|lpddr|gddr|nvme|pcie|hdr|uhd|qled|oled|amoled|ipx|ip)\d+[a-z]?$/;

/** Normalises a model code for comparison: lowercase alphanumerics only ("WH-1000XM6" === "wh1000xm6"). */
export function normalizeModelCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Finds a manufacturer model code in free text: a token of 5–20 characters made of letters, digits and inner hyphens
 * that contains at least one digit and at least two letters, and is not a unit-anchored spec ("128GB", "2.0HP", "55inch").
 * Exactly one distinct code (after normalisation) is returned; zero or several distinct codes -> null, because choosing
 * between them would be a guess. Never invents a code: the returned string is a verbatim token from `text`.
 */
export function extractModelCode(text: string): string | null {
  const found = new Map<string, string>();

  for (const raw of text.split(/[\s,;:()\[\]{}/|]+/)) {
    const token = raw.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, "");

    if (token.length < 5 || token.length > 20 || !/^[a-z0-9]+(-[a-z0-9]+)*$/i.test(token)) continue;
    if (!/\d/.test(token) || token.replace(/[^a-z]/gi, "").length < 2) continue;
    if (SPEC_TOKEN_PATTERN.test(token) || /^\d/.test(token) || GENERIC_STANDARD_CODE.test(normalizeModelCode(token))) continue;

    found.set(normalizeModelCode(token), token);
  }

  return found.size === 1 ? [...found.values()][0] : null;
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
    return { brand: null, model: null, variant: null, searchName: "", confidence: "LOW", discoveryEligible: false, possibleBrand: null, possibleModel: null, modelNumber: null };
  }

  const modelNumber = extractModelCode(title);
  const lower = title.toLowerCase();
  const brandMatch = KNOWN_BRANDS.find((brand) => new RegExp(`\\b${brand}\\b`, "i").test(lower));

  if (!brandMatch) {
    const { eligible, possibleBrand, possibleModel } = assessDiscoveryEligibility(title);

    return { brand: null, model: null, variant: null, searchName: "", confidence: "LOW", discoveryEligible: eligible, possibleBrand, possibleModel, modelNumber };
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

  // A recognised known brand always justifies discovery — trivially true,
  // and `possibleBrand`/`possibleModel` stay null since the REAL, curated
  // `brand`/`model` above already fill that role.
  return { brand, model, variant, searchName, confidence, discoveryEligible: true, possibleBrand: null, possibleModel: null, modelNumber };
}

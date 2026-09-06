/**
 * Conservative product-fact extraction from an explicitly-opened, rendered
 * Shopee product page (task sections 4/6/7/8/9).
 *
 * Runs entirely against a `Document` already sitting in the admin's own
 * browser tab — no network calls, no hidden API replay, no cookie/token
 * reading. Every rule here exists to AVOID a wrong guess, not to maximize
 * how often a value is found: when the page's own structure does not make
 * something unambiguous, this returns null/incomplete rather than picking
 * the "most likely" candidate.
 *
 * -----------------------------------------------------------------------------
 * Why structural heuristics, not exact Shopee selectors
 * -----------------------------------------------------------------------------
 * Shopee's real DOM uses obfuscated, frequently-churning class names — this
 * module deliberately does NOT hardcode any of them (that would be exactly
 * the "scrape Shopee harder" this task explicitly forbids, and would break
 * on Shopee's next deploy anyway). Instead it uses stable STRUCTURAL and
 * SEMANTIC signals every product page shares:
 *   - JSON-LD `Product`/`Offer` structured data, when present (highest
 *     confidence — schema.org fields are unambiguous by construction);
 *   - the page's single `<h1>` as the product title anchor;
 *   - `<del>`/`<s>`/inline `text-decoration: line-through`/a class or
 *     data-attribute containing "original"/"was"/"list-price"/"strike" for
 *     a reference price — never a plain higher number;
 *   - a small, explicit keyword denylist (installment/month, voucher,
 *     cashback, coins, shipping, bundle, "up to X%", recommendation/
 *     similar/related product sections) applied to a candidate's own text
 *     AND its ancestor chain, so a price sitting inside an excluded
 *     section — visually or semantically — is never picked up.
 */

const MAX_TITLE_LENGTH = 300;
const MAX_ANCESTOR_EXCLUSION_DEPTH = 8;

/** Attribute/class fragments marking a whole subtree as NOT the main product (recommendation rails, vouchers, coins, etc.) — checked case-insensitively against class/id/data-testid. */
const EXCLUDED_SUBTREE_MARKERS = [
  "recommend",
  "similar",
  "suggest",
  "related",
  "you-may-like",
  "also-like",
  "cart-drawer",
  "voucher",
  "coin",
  "cashback",
  "installment",
];

/** Free-text patterns that disqualify a price candidate wherever they appear in its own text or an ancestor's, regardless of markup. */
const EXCLUDED_TEXT_PATTERNS = [
  /installment/i,
  /\/\s*month\b/i,
  /voucher/i,
  /cashback/i,
  /\bcoins?\b/i,
  /shipping/i,
  /bundle/i,
  /up to \d+%/i,
  /add-?on/i,
];

const SOLD_OUT_PATTERNS = [/sold\s*out/i, /out\s*of\s*stock/i];

/** A reasonably strict Ringgit price token: RM followed by digits/commas and an optional 1-2 decimal places. Matched against an element's OWN trimmed text (not a whole paragraph), so "RM100 shipping fee applies" never matches this pattern at the price-node level even before the keyword check runs. */
const PRICE_TOKEN_PATTERN = /^RM\s?[\d,]+(?:\.\d{1,2})?$/i;

function isElement(node) {
  return !!node && node.nodeType === 1;
}

function attributeBlob(el) {
  const testId = typeof el.getAttribute === "function" ? (el.getAttribute("data-testid") ?? "") : "";

  return `${el.className ?? ""} ${el.id ?? ""} ${testId}`.toLowerCase();
}

/** Walks up the ancestor chain (bounded) checking for an excluded-subtree marker on the element itself or any ancestor. */
function isInExcludedSubtree(el) {
  let node = el;
  let depth = 0;

  while (isElement(node) && depth < MAX_ANCESTOR_EXCLUSION_DEPTH) {
    const blob = attributeBlob(node);

    if (EXCLUDED_SUBTREE_MARKERS.some((marker) => blob.includes(marker))) {
      return true;
    }

    node = node.parentElement;
    depth += 1;
  }

  return false;
}

/** Text belonging DIRECTLY to `el` — its own bare text-node children only, never a descendant element's text. Using this (instead of the recursive `textContent`) is what keeps ancestor climbing from leaking an unrelated SIBLING subtree's words (e.g. a nearby "/month" label) onto a candidate that has nothing to do with it. */
function directText(el) {
  let text = "";

  for (const child of el.childNodes ?? []) {
    if (child.nodeType === 3) {
      text += child.textContent ?? "";
    }
  }

  return text;
}

/**
 * Checks the candidate's own direct text and its ancestor chain's DIRECT
 * text (bounded) for an excluded free-text pattern (installment/voucher/
 * cashback/coins/shipping/bundle/"up to X%") — e.g. `<div>RM8.33<span/>
 * /month</div>` catches the trailing "/month" sitting right next to the
 * price as a sibling text node. Deliberately NOT `ancestor.textContent`
 * (recursive over every descendant): climbing even a couple of levels
 * would otherwise pick up an unrelated COUSIN subtree's wording the moment
 * two candidates share a common ancestor — which subtree-marker exclusion
 * (isInExcludedSubtree) already handles correctly via class/id instead.
 */
function hasExcludedTextNearby(el) {
  let node = el;
  let depth = 0;

  while (isElement(node) && depth < MAX_ANCESTOR_EXCLUSION_DEPTH) {
    if (EXCLUDED_TEXT_PATTERNS.some((pattern) => pattern.test(directText(node)))) {
      return true;
    }

    node = node.parentElement;
    depth += 1;
  }

  return false;
}

function isStruckThrough(el) {
  const tag = el.tagName ? el.tagName.toLowerCase() : "";

  if (tag === "del" || tag === "s") {
    return true;
  }

  const inlineStyle = (el.getAttribute && el.getAttribute("style")) || "";

  if (/text-decoration\s*:\s*[^;]*line-through/i.test(inlineStyle)) {
    return true;
  }

  const blob = attributeBlob(el);

  return ["original", "was-price", "list-price", "strike"].some((marker) => blob.includes(marker));
}

function parsePriceAmount(text) {
  const cleaned = text.replace(/[^\d.]/g, "");
  const parsed = Number.parseFloat(cleaned);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Collects every leaf-ish element whose OWN trimmed text is a bare Ringgit
 * price token, splitting them into current-price vs reference-price
 * candidates and dropping anything inside an excluded subtree or near
 * excluded text. `doc.body` is the search root — never `<head>`, where a
 * meta/JSON-LD price does not represent a rendered, visible price.
 */
function collectPriceCandidates(doc) {
  const current = new Set();
  const reference = new Set();

  if (!doc.body) {
    return { current, reference };
  }

  const all = doc.body.querySelectorAll("*");

  for (const el of all) {
    // Only a leaf-ish element's OWN text is considered — an ancestor
    // wrapping both the price and unrelated text would otherwise also
    // "contain" the same digits, double-counting the same value under a
    // much noisier text blob.
    if (el.children && el.children.length > 0) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (!PRICE_TOKEN_PATTERN.test(text)) {
      continue;
    }

    if (isInExcludedSubtree(el) || hasExcludedTextNearby(el)) {
      continue;
    }

    const amount = parsePriceAmount(text);

    if (amount === null) {
      continue;
    }

    if (isStruckThrough(el)) {
      reference.add(amount);
    } else {
      current.add(amount);
    }
  }

  return { current, reference };
}

function findProductScopeTitle(doc) {
  const heading = doc.body ? doc.body.querySelectorAll("h1") : [];
  const nonBlank = [...heading].filter((el) => (el.textContent ?? "").trim().length > 0 && !isInExcludedSubtree(el));

  if (nonBlank.length === 1) {
    return nonBlank[0].textContent.trim().slice(0, MAX_TITLE_LENGTH);
  }

  const ogTitle = doc.querySelector('meta[property="og:title"]');
  const ogContent = ogTitle ? (ogTitle.getAttribute("content") ?? "").trim() : "";

  // A generic, site-scoped title (e.g. "Shopee Malaysia | Buy X Online")
  // is never product-scoped enough to trust — see this module's own doc.
  if (ogContent.length > 0 && !/shopee/i.test(ogContent)) {
    return ogContent.slice(0, MAX_TITLE_LENGTH);
  }

  return null;
}

function findJsonLdProduct(doc) {
  const blocks = doc.querySelectorAll('script[type="application/ld+json"]');

  for (const block of blocks) {
    let parsed;

    try {
      parsed = JSON.parse(block.textContent ?? "");
    } catch {
      continue;
    }

    const nodes = Array.isArray(parsed) ? parsed : [parsed];

    for (const node of nodes) {
      if (node && (node["@type"] === "Product" || (Array.isArray(node["@type"]) && node["@type"].includes("Product")))) {
        return node;
      }
    }
  }

  return null;
}

function firstOffer(offers) {
  if (Array.isArray(offers)) {
    return offers.find((entry) => entry && typeof entry === "object") ?? null;
  }

  return offers && typeof offers === "object" ? offers : null;
}

function findImageUrl(doc) {
  const ogImage = doc.querySelector('meta[property="og:image"]');
  const content = ogImage ? (ogImage.getAttribute("content") ?? "").trim() : "";

  return content.length > 0 ? content : null;
}

function findAvailability(doc) {
  if (!doc.body) {
    return "unknown";
  }

  const bodyText = doc.body.textContent ?? "";

  // A page-wide check is acceptable ONLY for this specific, unambiguous
  // phrase match (never for price, which needs positional precision) —
  // still excludes recommendation-section false positives by checking each
  // matching element individually rather than the whole body blindly.
  const candidates = doc.body.querySelectorAll("*");

  for (const el of candidates) {
    if (el.children && el.children.length > 0) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (SOLD_OUT_PATTERNS.some((pattern) => pattern.test(text)) && !isInExcludedSubtree(el)) {
      return "out_of_stock";
    }
  }

  // A page-level phrase (rare, but keeps this from missing an
  // availability banner that isn't itself a leaf node) — same patterns,
  // whole-body fallback, still never used to positively confirm in-stock.
  if (SOLD_OUT_PATTERNS.some((pattern) => pattern.test(bodyText))) {
    return "out_of_stock";
  }

  return "unknown";
}

/**
 * Extracts conservative product facts from `doc`.
 *
 * Returns `{ ready: false }` when the page does not yet show enough to
 * extract anything at all (caller should keep polling), `{ ready: true,
 * incomplete: true, reason }` when SOME product signal exists but the
 * conservative rules refuse to guess (ambiguous multi-variant price, no
 * title), or `{ ready: true, incomplete: false, facts }` on success.
 */
export function extractShopeeProductFacts(doc) {
  const jsonLdProduct = findJsonLdProduct(doc);
  const jsonLdOffer = jsonLdProduct ? firstOffer(jsonLdProduct.offers) : null;

  let title = typeof jsonLdProduct?.name === "string" && jsonLdProduct.name.trim().length > 0 ? jsonLdProduct.name.trim() : null;

  if (!title) {
    title = findProductScopeTitle(doc);
  }

  const jsonLdPrice =
    jsonLdOffer && typeof jsonLdOffer.price !== "undefined" ? parsePriceAmount(String(jsonLdOffer.price)) : null;

  let currentPrice = jsonLdPrice;
  let ambiguousPrice = false;
  let referencePrice = null;

  if (currentPrice === null) {
    const { current, reference } = collectPriceCandidates(doc);

    if (current.size === 1) {
      currentPrice = [...current][0];
    } else if (current.size > 1) {
      ambiguousPrice = true;
    }

    if (currentPrice !== null && reference.size === 1) {
      const candidate = [...reference][0];

      referencePrice = candidate > currentPrice ? candidate : null;
    }
  } else {
    // JSON-LD gave a confident current price; still look for a genuinely
    // higher struck-through DOM price as the reference — JSON-LD rarely
    // carries an explicit "was" price of its own.
    const { reference } = collectPriceCandidates(doc);

    if (reference.size === 1) {
      const candidate = [...reference][0];

      referencePrice = candidate > currentPrice ? candidate : null;
    }
  }

  const availability = findAvailability(doc);
  const imageUrl = findImageUrl(doc);

  if (ambiguousPrice) {
    return { ready: true, incomplete: true, reason: "Multiple variant prices are shown with no single selected price." };
  }

  if (!title || currentPrice === null) {
    return { ready: false };
  }

  return {
    ready: true,
    incomplete: false,
    facts: {
      title,
      currentPrice,
      referencePrice,
      currency: "MYR",
      availability,
      imageUrl,
    },
  };
}

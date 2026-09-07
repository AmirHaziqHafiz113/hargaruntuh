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
 *     section — visually or semantically — is never picked up;
 *   - for availability specifically: the state of the main purchase
 *     control (Add to Cart/Buy Now/Buy With Voucher/Checkout) takes
 *     precedence over any scattered page text, and text evidence itself
 *     is scanned only when visible (not `hidden`/`aria-hidden`/inline
 *     `display:none`/`visibility:hidden`) and never from `<script>`/
 *     `<style>`/`<template>`/`<noscript>` — see findAvailability's own
 *     doc for the exact precedence and why (a raw embedded JSON blob, a
 *     hidden not-currently-selected variant state, or a disabled
 *     color/size swatch must never flip a purchasable product to
 *     out_of_stock).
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

/**
 * "IN STOCK" (or similar) as a leaf element's own bare text — deliberately
 * NOT matched when the same text is negated ("Not in stock", "No longer in
 * stock"), so a negated phrase never gets read as positive evidence.
 */
const IN_STOCK_TEXT_PATTERN = /\bin\s*stock\b/i;
const NEGATED_IN_STOCK_PATTERN = /\b(not|no longer|currently\s+not)\s+in\s*stock\b/i;

/** Elements whose OWN text is never product content regardless of visibility — raw script/style source, or an inert <template> (whose content Shopee may still hydrate from a hidden clone). Availability-only: price/title extraction is untouched by this task and keeps scanning without this filter. */
const NON_CONTENT_TAGS = new Set(["script", "style", "template", "noscript"]);

/**
 * Additional subtree markers for AVAILABILITY ONLY — a separate list from
 * EXCLUDED_SUBTREE_MARKERS (price/title) so this task's fix cannot change
 * price/title behavior at all. Adds page-chrome and carousel sections,
 * which section 2's own "do not infer from" list calls out explicitly.
 */
const AVAILABILITY_EXCLUDED_SUBTREE_MARKERS = [...EXCLUDED_SUBTREE_MARKERS, "header", "footer", "carousel"];

/** Purchase-action button/control text — "Add to Cart", "Buy Now", "Buy With Voucher", "Checkout" and close variants. Matched against a button-like element's own accessible text. */
const PURCHASE_ACTION_PATTERN = /add to cart|buy now|buy with voucher|checkout/i;

/** A reasonably strict Ringgit price token: RM followed by digits/commas and an optional 1-2 decimal places. Matched against an element's OWN trimmed text (not a whole paragraph), so "RM100 shipping fee applies" never matches this pattern at the price-node level even before the keyword check runs. */
const PRICE_TOKEN_PATTERN = /^RM\s?[\d,]+(?:\.\d{1,2})?$/i;

function isElement(node) {
  return !!node && node.nodeType === 1;
}

function attributeBlob(el) {
  const testId = typeof el.getAttribute === "function" ? (el.getAttribute("data-testid") ?? "") : "";

  return `${el.className ?? ""} ${el.id ?? ""} ${testId}`.toLowerCase();
}

/**
 * Walks up the ancestor chain (bounded) checking for an excluded-subtree
 * marker on the element itself or any ancestor. `markers` defaults to the
 * price/title list (EXCLUDED_SUBTREE_MARKERS) so every EXISTING call site
 * (price/title extraction) is completely unaffected; availability passes
 * its own, separate AVAILABILITY_EXCLUDED_SUBTREE_MARKERS list instead of
 * widening the shared one (task: do not change price/title behavior).
 */
function isInExcludedSubtree(el, markers = EXCLUDED_SUBTREE_MARKERS) {
  let node = el;
  let depth = 0;

  while (isElement(node) && depth < MAX_ANCESTOR_EXCLUSION_DEPTH) {
    const blob = attributeBlob(node);

    if (markers.some((marker) => blob.includes(marker))) {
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

/**
 * "After Voucher" price qualifier (task: "AFTER-VOUCHER SAFETY" — Shopee
 * sometimes shows ONLY a voucher-conditional price, e.g. "RM88.91 After
 * Voucher", with no other displayed price at all). This is DELIBERATELY
 * narrower than, and checked SEPARATELY from, the generic `/voucher/i`
 * entry in EXCLUDED_TEXT_PATTERNS above — that broad pattern exists to
 * reject unrelated voucher-CLAIM promotional text ("Get RM10 Voucher!",
 * "Shop Vouchers available"), which is not the product's own price and
 * must stay excluded. A price specifically labelled "After Voucher",
 * however, IS the product's own currently-displayed price — Cheapskit may
 * still use it (conditionally, see priceQualifier below), so it must never
 * be silently dropped to null the way the generic voucher exclusion would.
 *
 * Checks both a bare text-node sibling (`<div>RM88.91<span/>After
 * Voucher</div>`) and a wrapped leaf sibling ELEMENT (`<div>RM88.91</div>
 * <div>After Voucher</div>`), at each bounded ancestor level — Shopee's
 * real markup is not known in advance, so both shapes are checked rather
 * than assuming one.
 */
const AFTER_VOUCHER_QUALIFIER_PATTERN = /after\s*voucher/i;

function hasQualifierLabelNearby(el, pattern) {
  let node = el;
  let depth = 0;

  while (isElement(node) && depth < MAX_ANCESTOR_EXCLUSION_DEPTH) {
    if (pattern.test(directText(node))) {
      return true;
    }

    const parent = node.parentElement;

    if (isElement(parent)) {
      for (const sibling of parent.children) {
        if (sibling !== node && sibling.children.length === 0 && pattern.test((sibling.textContent ?? "").trim())) {
          return true;
        }
      }
    }

    node = node.parentElement;
    depth += 1;
  }

  return false;
}

/** How far to climb checking for a hidden ancestor — bounded, and deliberately NOT a `getComputedStyle` walk (task: "do not implement expensive whole-page style walking"). Only attributes/inline styles actually present on the element are consulted. */
const MAX_VISIBILITY_ANCESTOR_DEPTH = 6;

/** True when `el` itself is hidden via a `hidden` attribute, `aria-hidden="true"`, or an inline `display: none` / `visibility: hidden` style. Does not climb — see isVisible for the bounded ancestor walk. */
function isDirectlyHidden(el) {
  if (typeof el.hasAttribute === "function" && el.hasAttribute("hidden")) {
    return true;
  }

  if (typeof el.getAttribute === "function") {
    if ((el.getAttribute("aria-hidden") ?? "").toLowerCase() === "true") {
      return true;
    }

    const inlineStyle = el.getAttribute("style") ?? "";

    if (/display\s*:\s*none/i.test(inlineStyle) || /visibility\s*:\s*hidden/i.test(inlineStyle)) {
      return true;
    }
  }

  return false;
}

/** True when `el` OR any ancestor within a bounded distance is hidden — a stray "Out of Stock" node left in the DOM but hidden (a common SPA pattern for a not-currently-selected variant/state) must never count as visible evidence. */
function isVisible(el) {
  let node = el;
  let depth = 0;

  while (isElement(node) && depth < MAX_VISIBILITY_ANCESTOR_DEPTH) {
    if (isDirectlyHidden(node)) {
      return false;
    }

    node = node.parentElement;
    depth += 1;
  }

  return true;
}

/** True for a disabled control: a `disabled` DOM property/attribute, or `aria-disabled="true"`. */
function isDisabledControl(el) {
  if (el.disabled === true) {
    return true;
  }

  if (typeof el.hasAttribute === "function" && el.hasAttribute("disabled")) {
    return true;
  }

  return typeof el.getAttribute === "function" && (el.getAttribute("aria-disabled") ?? "").toLowerCase() === "true";
}

/** The accessible text of a button-like control: rendered text for a `<button>`/`role="button"` element, or the `value` attribute for an `<input type="button"|"submit">`. */
function controlText(el) {
  const tag = el.tagName ? el.tagName.toLowerCase() : "";

  if (tag === "input") {
    return (el.getAttribute("value") ?? "").trim();
  }

  return (el.textContent ?? "").trim();
}

/**
 * Scans every button-like control on the page for purchase-action signals,
 * skipping anything hidden or inside an excluded subtree (recommendation
 * rails, vouchers, page chrome, carousels — AVAILABILITY_EXCLUDED_SUBTREE_MARKERS).
 *
 *   hasEnabled          — an enabled "Add to Cart"/"Buy Now"/"Buy With
 *                          Voucher"/"Checkout" control exists: the
 *                          strongest possible "purchase is possible right
 *                          now" signal (task section 3's own example).
 *   hasDisabledOrSoldOut — a purchase-action control is DISABLED, or a
 *                          button-like control's own text has itself
 *                          become "Sold Out"/"Out of Stock" (the CTA
 *                          replaced by an unavailable state) — the
 *                          strongest possible negative signal.
 *
 * A disabled, non-purchase control (e.g. a sold-out COLOR/SIZE swatch,
 * which never matches PURCHASE_ACTION_PATTERN) affects neither flag — task
 * section 6 test C's exact case.
 */
function findPurchaseButtonSignals(doc) {
  let hasEnabled = false;
  let hasDisabledOrSoldOut = false;

  if (!doc.body) {
    return { hasEnabled, hasDisabledOrSoldOut };
  }

  const controls = doc.body.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]');

  for (const control of controls) {
    if (!isVisible(control) || isInExcludedSubtree(control, AVAILABILITY_EXCLUDED_SUBTREE_MARKERS)) {
      continue;
    }

    const text = controlText(control);
    const isPurchaseAction = PURCHASE_ACTION_PATTERN.test(text);
    const isSoldOutLabel = SOLD_OUT_PATTERNS.some((pattern) => pattern.test(text));

    if (isSoldOutLabel) {
      hasDisabledOrSoldOut = true;
      continue;
    }

    if (!isPurchaseAction) {
      continue;
    }

    if (isDisabledControl(control)) {
      hasDisabledOrSoldOut = true;
    } else {
      hasEnabled = true;
    }
  }

  return { hasEnabled, hasDisabledOrSoldOut };
}

/**
 * Scans leaf text nodes (never `<script>`/`<style>`/`<template>`/
 * `<noscript>`, never hidden, never inside an excluded subtree) for
 * standalone "IN STOCK" / "Sold Out"/"Out of Stock" phrases.
 */
function findAvailabilityTextSignals(doc) {
  let hasInStockText = false;
  let hasSoldOutText = false;

  if (!doc.body) {
    return { hasInStockText, hasSoldOutText };
  }

  const all = doc.body.querySelectorAll("*");

  for (const el of all) {
    const tag = el.tagName ? el.tagName.toLowerCase() : "";

    if (NON_CONTENT_TAGS.has(tag)) {
      continue;
    }

    if (el.children && el.children.length > 0) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (text.length === 0) {
      continue;
    }

    if (!isVisible(el) || isInExcludedSubtree(el, AVAILABILITY_EXCLUDED_SUBTREE_MARKERS)) {
      continue;
    }

    if (SOLD_OUT_PATTERNS.some((pattern) => pattern.test(text))) {
      hasSoldOutText = true;
    } else if (IN_STOCK_TEXT_PATTERN.test(text) && !NEGATED_IN_STOCK_PATTERN.test(text)) {
      hasInStockText = true;
    }
  }

  return { hasInStockText, hasSoldOutText };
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
 * A candidate price is excluded when a SIBLING leaf (same immediate parent
 * — a "row") reads as one of the Shopee Price Breakdown popup's own labels
 * (Original Price / Product Discount / Shop Voucher Discount / Voucher
 * Discount / Estimated Price — see price-breakdown-extract.js). Without
 * this, a bare positive value like "RM649.00" or "RM88.91" inside that
 * popup — which is read separately and more precisely by
 * price-breakdown-extract.js's own label-value association — would ALSO
 * look like an ordinary product price to this generic scanner, and a
 * SECOND distinct value alongside the real `.price-current` reading would
 * make `extractShopeeProductFacts` report a false "ambiguous multi-variant
 * price" the moment the popup is open. This check can only ever REMOVE a
 * candidate, never add one, so it cannot change any existing fixture's
 * result unless that fixture's markup itself contains one of these five
 * labels as a sibling of a price node (none of extract.test.js's fixtures
 * do — verified by the full suite staying green).
 */
const PRICE_BREAKDOWN_LABEL_PATTERN = /original\s*price|product\s*discount|voucher\s*discount|estimated\s*price/i;

function isSiblingOfPriceBreakdownLabel(el) {
  const parent = el.parentElement;

  if (!isElement(parent)) {
    return false;
  }

  for (const sibling of parent.children) {
    // Only a LEAF sibling's text counts — a big, non-leaf container sibling
    // (e.g. the whole Price Breakdown popup, if it happens to share a
    // grandparent with an unrelated price) would otherwise leak its ENTIRE
    // recursive text content ("Original Price RM649.00 Product Discount
    // ...") onto a price that has nothing to do with it. Same reasoning as
    // hasExcludedTextNearby's own "direct text only" rule above.
    if (sibling !== el && sibling.children.length === 0 && PRICE_BREAKDOWN_LABEL_PATTERN.test((sibling.textContent ?? "").trim())) {
      return true;
    }
  }

  return false;
}

/**
 * Collects every leaf-ish element whose OWN trimmed text is a bare Ringgit
 * price token, splitting them into current-price vs reference-price
 * candidates and dropping anything inside an excluded subtree or near
 * excluded text. `doc.body` is the search root — never `<head>`, where a
 * meta/JSON-LD price does not represent a rendered, visible price.
 *
 * `current` is a `Map<amount, qualifier>` (not a plain `Set`) so a single
 * unambiguous current-price candidate can carry its "After Voucher"
 * qualifier (task: AFTER-VOUCHER SAFETY) through to the caller — `.size`
 * still gives the count of DISTINCT amounts, exactly like the `Set` this
 * replaces, so the existing ambiguous-price logic below is unaffected.
 */
function collectPriceCandidates(doc) {
  const current = new Map();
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

    if (isInExcludedSubtree(el) || isSiblingOfPriceBreakdownLabel(el)) {
      continue;
    }

    const afterVoucher = hasQualifierLabelNearby(el, AFTER_VOUCHER_QUALIFIER_PATTERN);

    // The generic voucher-promotion exclusion (EXCLUDED_TEXT_PATTERNS'
    // `/voucher/i`) is deliberately bypassed for a price specifically
    // labelled "After Voucher" — see hasQualifierLabelNearby's own doc for
    // why that is a DIFFERENT thing from an unrelated voucher-claim banner.
    if (!afterVoucher && hasExcludedTextNearby(el)) {
      continue;
    }

    const amount = parsePriceAmount(text);

    if (amount === null) {
      continue;
    }

    if (isStruckThrough(el)) {
      reference.add(amount);
    } else {
      current.set(amount, afterVoucher ? "AFTER_VOUCHER" : "NORMAL");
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

/**
 * Product-scoped availability, in strict precedence order (task section 3):
 *
 *   1. An ENABLED purchase-action control (Add to Cart / Buy Now / Buy
 *      With Voucher / Checkout) is the strongest possible signal that a
 *      purchase is possible RIGHT NOW — nothing else can override it, not
 *      even a visible "Sold Out" node elsewhere on the page. This is the
 *      exact fix for the reported bug: an unrelated/hidden "out of stock"
 *      node (a raw <script> JSON blob, a hidden not-currently-selected
 *      variant state, a disabled COLOR/SIZE swatch, a recommendation
 *      card, page chrome) can no longer flip a genuinely purchasable
 *      product to out_of_stock.
 *   2. A purchase-action control that is DISABLED, or a button-like
 *      control whose own text has BECOME "Sold Out"/"Out of Stock" (the
 *      CTA replaced by an unavailable state), is the strongest possible
 *      negative signal.
 *   3. Neither purchase-control signal exists at all — fall back to
 *      scoped, visible text evidence only (never `<script>`/`<style>`/
 *      `<template>`/`<noscript>`, never hidden, never inside an excluded
 *      subtree). Conflicting text evidence (both "IN STOCK" and "Sold
 *      Out" visible, with no purchase control to break the tie) resolves
 *      to "unknown" — never a guess.
 */
function findAvailability(doc) {
  if (!doc.body) {
    return "unknown";
  }

  const { hasEnabled, hasDisabledOrSoldOut } = findPurchaseButtonSignals(doc);

  if (hasEnabled) {
    return "in_stock";
  }

  if (hasDisabledOrSoldOut) {
    return "out_of_stock";
  }

  const { hasInStockText, hasSoldOutText } = findAvailabilityTextSignals(doc);

  if (hasInStockText && hasSoldOutText) {
    return "unknown";
  }

  if (hasInStockText) {
    return "in_stock";
  }

  if (hasSoldOutText) {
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
  // JSON-LD represents the actual listed price, not a conditional one — no
  // mechanism exists to detect an "After Voucher" qualifier from structured
  // data, so a JSON-LD-sourced price is always NORMAL. Only the DOM-scan
  // path below can ever produce AFTER_VOUCHER (task: AFTER-VOUCHER SAFETY).
  let priceQualifier = "NORMAL";

  if (currentPrice === null) {
    const { current, reference } = collectPriceCandidates(doc);

    if (current.size === 1) {
      const [[amount, qualifier]] = current;

      currentPrice = amount;
      priceQualifier = qualifier;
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
      priceQualifier,
      referencePrice,
      currency: "MYR",
      availability,
      imageUrl,
    },
  };
}

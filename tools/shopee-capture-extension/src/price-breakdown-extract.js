/**
 * Conservative extraction of Shopee's product-page "Price Breakdown" popup
 * (task: production evidence — "Shopee product page itself exposes a
 * visible Price Breakdown popup when the price/voucher icon is
 * hovered/opened").
 *
 * This is now the PREFERRED Shopee reference-price evidence source — see
 * capture-session.js's own doc for the precedence: Price Breakdown, when
 * readable, is attached to a successful product capture's `facts`; the
 * server (src/shopee/analyze-captured.ts) prefers it over the plain
 * struck-through-price reading, which in turn is preferred over cart
 * capture (never removed, only demoted to a fallback).
 *
 * Same label-value-association discipline as cart-extract.js: a value is
 * only ever accepted when clearly tied to one of the five known labels
 * (Original Price / Product Discount / Shop Voucher Discount / Voucher
 * Discount / Estimated Price) — never an arbitrary RM figure elsewhere on
 * the page. Returns RAW, UNVALIDATED numbers only; every arithmetic
 * relationship is re-derived and re-checked server-side
 * (src/shopee/validate-price-breakdown.ts) — task section 6: "Do not trust
 * extension arithmetic" applies here exactly as it does to cart capture.
 */

const MAX_VISIBILITY_ANCESTOR_DEPTH = 6;
const NON_CONTENT_TAGS = new Set(["script", "style", "template", "noscript"]);

function isElement(node) {
  return !!node && node.nodeType === 1;
}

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

function isLeaf(el) {
  const tag = el.tagName ? el.tagName.toLowerCase() : "";

  return !NON_CONTENT_TAGS.has(tag) && !(el.children && el.children.length > 0);
}

function parseAmount(token) {
  const cleaned = token.replace(/[^\d.]/g, "");
  const parsed = Number.parseFloat(cleaned);

  return Number.isFinite(parsed) ? parsed : null;
}

const VALUE_PATTERN = /-?RM\s?[\d,]+(?:\.\d{1,2})?/i;
const BARE_VALUE_PATTERN = /^-?RM\s?[\d,]+(?:\.\d{1,2})?$/i;

/**
 * Order matters: "Shop Voucher Discount" is checked BEFORE the generic
 * "Voucher Discount" so a label reading "Shop Voucher Discount -RM4.00"
 * matches `shopVoucherDiscount` and stops there — never ALSO matching the
 * generic `voucherDiscount` pattern (which "voucher discount" would
 * otherwise match as a substring of "shop voucher discount").
 */
const LABEL_DEFS = [
  { key: "originalPrice", pattern: /original\s*price/i },
  { key: "productDiscount", pattern: /product\s*discount/i },
  { key: "shopVoucherDiscount", pattern: /shop\s*voucher\s*discount/i },
  { key: "voucherDiscount", pattern: /voucher\s*discount/i },
  { key: "estimatedPrice", pattern: /estimated\s*price/i },
];

function findValueInRow(labelEl) {
  const row = labelEl.parentElement;

  if (!isElement(row)) {
    return null;
  }

  const leaves = row.querySelectorAll("*");

  for (const el of leaves) {
    if (el === labelEl || !isLeaf(el) || !isVisible(el)) {
      continue;
    }

    const text = (el.textContent ?? "").trim();
    const match = BARE_VALUE_PATTERN.exec(text);

    if (match) {
      return parseAmount(match[0]);
    }
  }

  return null;
}

/**
 * Reads the Price Breakdown popup's labels. Returns `{ ready: false }`
 * until Original Price is readable (the popup has not been opened/rendered
 * yet); the other four fields are optional, present whenever Shopee shows
 * them for this product.
 */
export function extractShopeePriceBreakdown(doc) {
  const facts = { originalPrice: null, productDiscount: null, shopVoucherDiscount: null, voucherDiscount: null, estimatedPrice: null };

  if (!doc.body) {
    return { ready: false };
  }

  const all = doc.body.querySelectorAll("*");

  for (const el of all) {
    if (!isLeaf(el) || !isVisible(el)) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (text.length === 0 || text.length > 60) {
      continue;
    }

    for (const { key, pattern } of LABEL_DEFS) {
      if (facts[key] !== null || !pattern.test(text)) {
        continue;
      }

      const combined = VALUE_PATTERN.exec(text);

      facts[key] = combined ? parseAmount(combined[0]) : findValueInRow(el);

      // Stop checking further labels against THIS text node once one
      // matched — prevents "Shop Voucher Discount" from also being read as
      // a generic "Voucher Discount" (see LABEL_DEFS's own ordering note).
      break;
    }
  }

  if (facts.originalPrice === null) {
    return { ready: false };
  }

  return { ready: true, facts };
}

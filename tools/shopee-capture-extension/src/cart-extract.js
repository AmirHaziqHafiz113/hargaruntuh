/**
 * Conservative extraction of Shopee's cart "Discount Detail" breakdown
 * (task: "Add a second, user-initiated Shopee evidence source: CART
 * DISCOUNT CAPTURE").
 *
 * Reads ONLY what the admin's own browser already renders after they
 * manually select the item in their Shopee cart and open the visible
 * Discount Detail panel — no automated add-to-cart, no quantity/variant
 * changes, no voucher application, no checkout, no hidden API calls.
 *
 * Returns RAW, UNVALIDATED numbers only. Every arithmetic relationship
 * (baseProductPrice = subtotal - productDiscount, etc.) is re-derived and
 * re-checked server-side (src/shopee/validate-cart-facts.ts) — this module
 * has no opinion on whether the numbers are internally consistent, only on
 * whether it could read them at all (task section 13: "Do not trust
 * extension arithmetic").
 *
 * -----------------------------------------------------------------------------
 * Label-value association (task section 7)
 * -----------------------------------------------------------------------------
 * A value is only ever accepted when it is clearly ASSOCIATED with one of
 * the five known labels (Subtotal / Product Discount / Voucher Discount /
 * Saved / Total Amount) — either combined in the same text node ("Subtotal
 * RM300.00") or as a value-shaped SIBLING leaf within the same row-like
 * parent. An unrelated RM figure elsewhere on the cart page (another
 * product's price, a shipping fee, a banner) is never picked up, because
 * nothing ties it to one of these labels.
 *
 * -----------------------------------------------------------------------------
 * Attribution safety (task section 6)
 * -----------------------------------------------------------------------------
 * `payableSelectedCount` counts distinct, currently-CHECKED cart rows whose
 * own price is greater than zero — a free RM0 gift is deliberately
 * excluded (it is not a discount driver). The server treats anything other
 * than exactly 1 as CART_CAPTURE_AMBIGUOUS; this module does not decide
 * that itself, it only counts.
 */

import { extractShopeeIdentityFromUrl } from "./identity.js";

const MAX_VISIBILITY_ANCESTOR_DEPTH = 6;
const MAX_ROW_ANCESTOR_DEPTH = 8;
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

/** Bounded ancestor climb — never a whole-page getComputedStyle walk (same constraint as extract.js's own availability fix). */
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

function parseCartAmount(token) {
  const cleaned = token.replace(/[^\d.]/g, "");
  const parsed = Number.parseFloat(cleaned);

  return Number.isFinite(parsed) ? parsed : null;
}

const VALUE_PATTERN = /-?RM\s?[\d,]+(?:\.\d{1,2})?/i;
const BARE_VALUE_PATTERN = /^-?RM\s?[\d,]+(?:\.\d{1,2})?$/i;

const LABEL_DEFS = [
  { key: "subtotal", pattern: /subtotal/i },
  { key: "productDiscount", pattern: /product\s*discount/i },
  { key: "voucherDiscount", pattern: /voucher\s*discount/i },
  { key: "saved", pattern: /\bsaved\b/i },
  { key: "totalAmount", pattern: /total\s*amount/i },
];

/** The value for a label found as a SIBLING leaf within the label's own parent ("row") — never a descendant of some unrelated distant container. */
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
      return parseCartAmount(match[0]);
    }
  }

  return null;
}

/**
 * Reads the five Discount Detail labels. Returns `{ ready: false }` until
 * BOTH Subtotal and Product Discount are readable (the SPA has not
 * rendered/expanded the panel yet); the other three fields are optional
 * evidence, present whenever Shopee happens to show them.
 */
function extractDiscountDetailFacts(doc) {
  const facts = { subtotal: null, productDiscount: null, voucherDiscount: null, saved: null, totalAmount: null };

  if (!doc.body) {
    return facts;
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

      // Combined label+value in the SAME node, e.g. "Subtotal RM300.00".
      const combined = VALUE_PATTERN.exec(text);

      facts[key] = combined ? parseCartAmount(combined[0]) : findValueInRow(el);
    }
  }

  return facts;
}

/** The single price-shaped leaf directly inside `row` (never descending into a nested row-like structure further than the row itself). Null when no price-shaped leaf exists (unreadable), 0 for a free item. */
function findRowPrice(row) {
  const leaves = row.querySelectorAll("*");

  for (const el of leaves) {
    if (!isLeaf(el) || !isVisible(el)) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (BARE_VALUE_PATTERN.test(text)) {
      return parseCartAmount(text);
    }
  }

  return null;
}

function findRowQuantity(row) {
  const numberInput = row.querySelector('input[type="number"]');

  if (numberInput) {
    const parsed = Number.parseInt(numberInput.getAttribute("value") ?? numberInput.value ?? "", 10);

    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }

  const leaves = row.querySelectorAll("*");

  for (const el of leaves) {
    if (!isLeaf(el) || !isVisible(el)) {
      continue;
    }

    const match = /\b(?:qty|quantity)\.?\s*:?\s*(\d+)\b/i.exec((el.textContent ?? "").trim());

    if (match) {
      const parsed = Number.parseInt(match[1], 10);

      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  return null;
}

function findRowIdentity(row) {
  const link = row.querySelector("a[href]");

  if (!link) {
    return null;
  }

  return extractShopeeIdentityFromUrl(link.href);
}

/**
 * Climbs from a checked checkbox to the nearest ancestor whose OWN subtree
 * contains a price-shaped leaf — the "row" for that selection, without
 * assuming any particular Shopee markup depth.
 */
function findRowForCheckbox(checkbox) {
  let node = checkbox.parentElement;
  let depth = 0;

  while (isElement(node) && depth < MAX_ROW_ANCESTOR_DEPTH) {
    if (findRowPrice(node) !== null) {
      return node;
    }

    node = node.parentElement;
    depth += 1;
  }

  return null;
}

/**
 * Counts distinct, currently-selected, non-zero-price cart rows
 * (`payableSelectedCount`) and, ONLY when exactly one exists, reads its
 * quantity and best-effort identity — task section 6's attribution-safety
 * rule applied at the read layer: never even attempt to attach
 * quantity/identity to an ambiguous multi-product selection.
 */
function findSelectionSignals(doc) {
  if (!doc.body) {
    return { payableSelectedCount: 0, quantity: null, itemShopId: null, itemItemId: null };
  }

  const checkboxes = doc.body.querySelectorAll('input[type="checkbox"]:checked');
  const rows = new Set();

  for (const checkbox of checkboxes) {
    if (!isVisible(checkbox)) {
      continue;
    }

    const row = findRowForCheckbox(checkbox);

    if (row) {
      rows.add(row);
    }
  }

  let payableSelectedCount = 0;
  let singlePayableRow = null;

  for (const row of rows) {
    const price = findRowPrice(row);

    // A free gift (price === 0) is allowed but never counted as a payable
    // driver of the discount (task section 6, test D).
    if (price !== null && price > 0) {
      payableSelectedCount += 1;
      singlePayableRow = row;
    }
  }

  if (payableSelectedCount !== 1 || !singlePayableRow) {
    return { payableSelectedCount, quantity: null, itemShopId: null, itemItemId: null };
  }

  const identity = findRowIdentity(singlePayableRow);

  return {
    payableSelectedCount,
    quantity: findRowQuantity(singlePayableRow),
    itemShopId: identity ? identity.shopId : null,
    itemItemId: identity ? identity.itemId : null,
  };
}

/**
 * Extracts cart-discount facts from `doc`.
 *
 * Returns `{ ready: false }` until the Discount Detail panel has rendered
 * enough to read at least Subtotal and Product Discount (the two REQUIRED
 * fields — see validate-cart-facts.ts), or `{ ready: true, facts }` with
 * every raw, unvalidated number/count this module could read.
 */
export function extractShopeeCartFacts(doc) {
  const discount = extractDiscountDetailFacts(doc);

  if (discount.subtotal === null || discount.productDiscount === null) {
    return { ready: false };
  }

  const selection = findSelectionSignals(doc);

  return {
    ready: true,
    facts: {
      subtotal: discount.subtotal,
      productDiscount: discount.productDiscount,
      voucherDiscount: discount.voucherDiscount,
      saved: discount.saved,
      totalAmount: discount.totalAmount,
      payableSelectedCount: selection.payableSelectedCount,
      quantity: selection.quantity,
      itemShopId: selection.itemShopId,
      itemItemId: selection.itemItemId,
    },
  };
}

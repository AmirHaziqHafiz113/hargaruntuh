/**
 * Conservative extraction of Shopee's product-page "Price Breakdown" popup
 * (task: production evidence — "Shopee product page itself exposes a
 * visible Price Breakdown popup when the price/voucher icon is
 * hovered/opened").
 *
 * This is the PREFERRED Shopee reference-price evidence source — the
 * server (src/shopee/analyze-captured.ts) prefers it over the plain
 * struck-through-price reading whenever it is readable.
 *
 * -----------------------------------------------------------------------------
 * Read WITHOUT interaction first (task Part 2 section 3)
 * -----------------------------------------------------------------------------
 * Before anything simulates a hover (see price-breakdown-reveal.js),
 * `extractShopeePriceBreakdown` itself tries TWO passes, in order:
 *
 *   1. LINKED — an element that is either self-marked (`role="tooltip"` /
 *      `role="dialog"`) or is the resolved target of another element's
 *      `aria-describedby`/`aria-controls` reference, AND contains a
 *      readable "Original Price" label. Accepted REGARDLESS of visibility —
 *      an accessibility relationship to the main price control is strong
 *      enough proof of "this hidden node belongs to the product's own
 *      price breakdown" that it does not need to already be visible.
 *   2. VISIBLE, coherent container — locate a VISIBLE "Original Price"
 *      label anywhere in the document, then compute the closest common
 *      ancestor of every OTHER visible label found nearby and re-read
 *      strictly WITHIN that one container (task section 6: "Require a
 *      coherent Price Breakdown container... Do not mix values from
 *      unrelated parts of the page").
 *
 * A hidden container with NEITHER signal (no ARIA linkage, no role) is
 * still rejected — task: "never read arbitrary hidden Shopee state or
 * script blobs".
 *
 * Returns RAW, UNVALIDATED numbers only; every arithmetic relationship is
 * re-derived and re-checked server-side (src/shopee/validate-price-breakdown.ts).
 */

const NON_CONTENT_TAGS = new Set(["script", "style", "template", "noscript"]);
const MAX_VISIBILITY_ANCESTOR_DEPTH = 6;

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

/**
 * `requireVisible` MUST match the caller's own visibility posture — a
 * hidden-allowed container scan (Phase 1, task section 3) that reads the
 * LABEL fine but then unconditionally demanded a visible VALUE sibling
 * would silently fail every hidden-but-linked read regardless of the flag
 * passed to scanContainerForLabels, defeating the whole point of Phase 1.
 */
function findValueInRow(labelEl, { requireVisible = true } = {}) {
  const row = labelEl.parentElement;

  if (!isElement(row)) {
    return null;
  }

  const leaves = row.querySelectorAll("*");

  for (const el of leaves) {
    if (el === labelEl || !isLeaf(el) || (requireVisible && !isVisible(el))) {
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

function emptyFacts() {
  return { originalPrice: null, productDiscount: null, shopVoucherDiscount: null, voucherDiscount: null, estimatedPrice: null };
}

/**
 * Scans every descendant of `container` (never `container` itself unless
 * it is also a leaf) for the five known labels, associating each with the
 * nearest value in its own row — task section 6: values are only ever
 * looked up WITHIN this one container, never document-wide.
 */
function scanContainerForLabels(container, { requireVisible }) {
  const facts = emptyFacts();

  if (!isElement(container)) {
    return facts;
  }

  const candidates = isLeaf(container) ? [container] : container.querySelectorAll("*");

  for (const el of candidates) {
    if (!isLeaf(el)) {
      continue;
    }

    if (requireVisible && !isVisible(el)) {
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

      facts[key] = combined ? parseAmount(combined[0]) : findValueInRow(el, { requireVisible });

      // Stop checking further labels against THIS text node once one
      // matched — prevents "Shop Voucher Discount" from also being read as
      // a generic "Voucher Discount" (see LABEL_DEFS's own ordering note).
      break;
    }
  }

  return facts;
}

function containsReadableLabel(container, key) {
  const def = LABEL_DEFS.find((entry) => entry.key === key);
  const candidates = isLeaf(container) ? [container] : container.querySelectorAll("*");

  for (const el of candidates) {
    if (!isLeaf(el)) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (text.length > 0 && text.length <= 60 && def.pattern.test(text)) {
      return true;
    }
  }

  return false;
}

/**
 * Phase 1 (task section 3): a container that is ALLOWED to be hidden,
 * because its relationship to the product's own price control is provable
 * via accessibility semantics — never a guessed class/data-attribute name.
 *
 *   - self-marked: `[role="tooltip"]` / `[role="dialog"]`.
 *   - referenced: any element's `aria-describedby`/`aria-controls` resolves
 *     (via `doc.getElementById`) to a target that itself reads as a
 *     coherent Price Breakdown container.
 *
 * Either way, the candidate must still contain a readable "Original Price"
 * label — an ARIA relationship alone is not enough to trust arbitrary
 * hidden content (task: "never read arbitrary hidden Shopee state").
 */
function findLinkedPriceBreakdownContainer(doc) {
  if (!doc.body) {
    return null;
  }

  const selfMarked = doc.body.querySelectorAll('[role="tooltip"], [role="dialog"]');

  for (const el of selfMarked) {
    if (containsReadableLabel(el, "originalPrice")) {
      return el;
    }
  }

  const referrers = doc.body.querySelectorAll("[aria-describedby], [aria-controls]");

  for (const referrer of referrers) {
    const idRefs = `${referrer.getAttribute("aria-describedby") ?? ""} ${referrer.getAttribute("aria-controls") ?? ""}`
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    for (const id of idRefs) {
      const target = doc.getElementById(id);

      if (target && containsReadableLabel(target, "originalPrice")) {
        return target;
      }
    }
  }

  return null;
}

/** How many ancestor levels findCoherentContainer will expand outward before giving up and using whatever it last reached — same bounded-climb convention as extract.js's MAX_ANCESTOR_EXCLUSION_DEPTH. */
const CONTAINER_EXPAND_DEPTH = 8;

function countReadableLabels(facts) {
  return Object.values(facts).filter((value) => value !== null).length;
}

/**
 * Expands outward from `anchorEl` (the "Original Price" leaf) one ancestor
 * level at a time, stopping the FIRST TIME the current candidate's own
 * scoped scan reads 2+ labels (task section 6's "coherent container:
 * contains multiple expected labels") — never expanding further once that
 * bar is met, which is exactly what keeps a same-named label sitting
 * elsewhere on the page (a stray "Product Discount" in an unrelated
 * section, say) from ever being pulled in: the moment a small-enough
 * ancestor already reads as coherent, expansion stops right there.
 *
 * Bounded by CONTAINER_EXPAND_DEPTH so a page where the labels never
 * cohere at all (e.g. only "Original Price" appears anywhere) still
 * terminates — landing on `root` (doc.body) in the worst case, which is
 * exactly the OLD whole-document-scan behaviour this replaces, so this is
 * a pure narrowing, never a regression.
 */
function findCoherentContainer(anchorEl, root) {
  let node = anchorEl.parentElement ?? root;
  let candidate = node;
  let depth = 0;

  while (isElement(node) && depth < CONTAINER_EXPAND_DEPTH) {
    candidate = node;

    const labelCount = countReadableLabels(scanContainerForLabels(node, { requireVisible: true }));

    if (labelCount >= 2 || node === root) {
      return node;
    }

    node = node.parentElement;
    depth += 1;
  }

  return candidate;
}

/**
 * Phase 2 (fallback): finds the FIRST visible leaf reading as "Original
 * Price" anywhere in the document — the required anchor field — without
 * yet trusting anything else about it.
 */
function findVisibleOriginalPriceAnchor(doc) {
  if (!doc.body) {
    return null;
  }

  const pattern = LABEL_DEFS.find((def) => def.key === "originalPrice").pattern;
  const all = doc.body.querySelectorAll("*");

  for (const el of all) {
    if (!isLeaf(el) || !isVisible(el)) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (text.length > 0 && text.length <= 60 && pattern.test(text)) {
      return el;
    }
  }

  return null;
}

/**
 * Reads the Price Breakdown popup's labels. Returns `{ ready: false }`
 * until Original Price is readable (the popup has not been opened/rendered
 * yet, and no product-scoped hidden container was found either); the other
 * four fields are optional, present whenever Shopee shows them for this
 * product.
 */
export function extractShopeePriceBreakdown(doc) {
  if (!doc.body) {
    return { ready: false };
  }

  const linked = findLinkedPriceBreakdownContainer(doc);

  if (linked) {
    const facts = scanContainerForLabels(linked, { requireVisible: false });

    if (facts.originalPrice !== null) {
      return { ready: true, facts };
    }
  }

  const anchor = findVisibleOriginalPriceAnchor(doc);

  if (!anchor) {
    return { ready: false };
  }

  const container = findCoherentContainer(anchor, doc.body);
  const facts = scanContainerForLabels(container, { requireVisible: true });

  if (facts.originalPrice === null) {
    return { ready: false };
  }

  return { ready: true, facts };
}

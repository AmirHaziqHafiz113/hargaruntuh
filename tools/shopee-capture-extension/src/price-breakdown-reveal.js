/**
 * Locates and reveals Shopee's product-page Price Breakdown trigger via a
 * SINGLE, bounded, read-only hover simulation — never a click, never any
 * interaction with Add to Cart/checkout/variants/vouchers/navigation (task
 * Part 2 sections 4/8). Only ever called from within an already-active,
 * user-initiated capture session (see capture-session.js) — the admin
 * explicitly started this by clicking "Capture from Shopee".
 *
 * -----------------------------------------------------------------------------
 * Finding the trigger (task section 8: "Hover Trigger Safety")
 * -----------------------------------------------------------------------------
 * The trigger is found THROUGH the main product-price DOM, never by
 * arbitrary screen coordinates and never by a guessed Shopee class name:
 *
 *   1. Anchor on the MAIN price — the exact DOM leaf whose text equals the
 *      already-validated `currentPrice` extract.js computed (there is no
 *      ambiguity risk here: extract.js already proved this number is
 *      unambiguous before this module is ever called).
 *   2. Climb a small, bounded number of ancestor levels from that anchor —
 *      this is "the price row/card", never the whole page.
 *   3. Within that bounded container ONLY, pick the first element that
 *      looks interactive (`svg`, `button`, `[role="button"]`,
 *      `[tabindex]`, `img`) and is not itself the anchor, not a purchase
 *      action (Add to Cart/Buy Now/...), and not inside an excluded
 *      subtree (voucher lists, shipping, recommendations).
 *
 * Because step 3 is scoped strictly to step 2's bounded container, a
 * similarly-shaped trigger sitting in an unrelated voucher list or a
 * recommendation card elsewhere on the page can never be selected — it
 * simply never enters the search.
 */

const CONTAINER_CLIMB_DEPTH = 5;
const MAX_EXCLUSION_DEPTH = 8;

const EXCLUDED_TRIGGER_SUBTREE_MARKERS = [
  "recommend",
  "similar",
  "suggest",
  "related",
  "you-may-like",
  "also-like",
  "voucher",
  "coin",
  "cashback",
  "shipping",
  "cart-drawer",
  "installment",
];

const PURCHASE_ACTION_PATTERN = /add to cart|buy now|buy with voucher|checkout/i;
const BARE_PRICE_TOKEN_PATTERN = /^RM\s?[\d,]+(?:\.\d{1,2})?$/i;
const TRIGGER_SELECTOR = 'svg, button, [role="button"], [tabindex], img';

function isElement(node) {
  return !!node && node.nodeType === 1;
}

function attributeBlob(el) {
  const testId = typeof el.getAttribute === "function" ? (el.getAttribute("data-testid") ?? "") : "";

  return `${el.className ?? ""} ${el.id ?? ""} ${testId}`.toLowerCase();
}

function isInExcludedSubtree(el) {
  let node = el;
  let depth = 0;

  while (isElement(node) && depth < MAX_EXCLUSION_DEPTH) {
    if (EXCLUDED_TRIGGER_SUBTREE_MARKERS.some((marker) => attributeBlob(node).includes(marker))) {
      return true;
    }

    node = node.parentElement;
    depth += 1;
  }

  return false;
}

function parseAmount(text) {
  const cleaned = text.replace(/[^\d.]/g, "");
  const parsed = Number.parseFloat(cleaned);

  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The exact DOM leaf whose own text is the already-validated `currentPrice`
 * — never a re-derivation, just locating the ONE node extract.js's own
 * unambiguous reading came from. Skips anything inside an excluded subtree
 * so a recommendation card coincidentally showing the SAME price can never
 * become the anchor (task section 8/E).
 */
function findMainPriceAnchor(doc, currentPrice) {
  if (!doc.body || typeof currentPrice !== "number") {
    return null;
  }

  const all = doc.body.querySelectorAll("*");

  for (const el of all) {
    if (el.children && el.children.length > 0) {
      continue;
    }

    const text = (el.textContent ?? "").trim();

    if (!BARE_PRICE_TOKEN_PATTERN.test(text)) {
      continue;
    }

    if (isInExcludedSubtree(el)) {
      continue;
    }

    if (parseAmount(text) === currentPrice) {
      return el;
    }
  }

  return null;
}

function climbBounded(el, depth) {
  let node = el;

  for (let i = 0; i < depth && isElement(node.parentElement); i += 1) {
    node = node.parentElement;
  }

  return node;
}

/**
 * Finds the exact product-price breakdown trigger, or `null` when none can
 * be confidently identified (task section 11: capture must not fail just
 * because this comes back empty — the caller treats `null` as "nothing to
 * hover" and finalizes the capture without a Price Breakdown).
 */
export function findPriceBreakdownTrigger(doc, currentPrice) {
  const anchor = findMainPriceAnchor(doc, currentPrice);

  if (!anchor) {
    return null;
  }

  const container = climbBounded(anchor, CONTAINER_CLIMB_DEPTH);
  const candidates = container.querySelectorAll(TRIGGER_SELECTOR);

  for (const candidate of candidates) {
    if (candidate === anchor) {
      continue;
    }

    if (isInExcludedSubtree(candidate)) {
      continue;
    }

    const text = (candidate.textContent ?? "").trim();

    if (PURCHASE_ACTION_PATTERN.test(text)) {
      continue;
    }

    return candidate;
  }

  return null;
}

const HOVER_EVENT_TYPES = ["pointerover", "mouseover", "mouseenter"];

/**
 * Dispatches a bounded, read-only hover sequence on `trigger` — real DOM
 * events only, NEVER a click, NEVER synthetic coordinates outside
 * `trigger`'s own element. `mouseenter` does not bubble per spec; the
 * other two do, matching how a real hover would actually propagate.
 *
 * Uses the ambient global `MouseEvent`/`PointerEvent` constructors
 * (available both in a real content script's page-global scope and in a
 * `@vitest-environment jsdom` test) rather than deriving one from a
 * `Document`'s `defaultView` — a document produced by `DOMParser` (as
 * every test fixture here is) has no `defaultView` of its own, and
 * constructing an event with an explicit `view` that isn't a real `Window`
 * throws.
 */
export function dispatchHoverReveal(trigger) {
  for (const type of HOVER_EVENT_TYPES) {
    const bubbles = type !== "mouseenter";
    let event;

    try {
      event =
        type === "pointerover" && typeof PointerEvent === "function"
          ? new PointerEvent(type, { bubbles, cancelable: true })
          : new MouseEvent(type, { bubbles, cancelable: true });
    } catch {
      event = new MouseEvent(type, { bubbles, cancelable: true });
    }

    trigger.dispatchEvent(event);
  }
}

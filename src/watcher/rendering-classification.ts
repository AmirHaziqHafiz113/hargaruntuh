/**
 * Rendering classification + embedded-data audit for the "Inspect Watch
 * Page" admin diagnostic (see inspect-watch-page.ts). Pure — no database,
 * no network, no JavaScript execution of any kind: every check here is a
 * bounded regex/string scan or a `JSON.parse` over an already-fetched HTML
 * string, the same conservative posture extract.ts's own strategies use.
 *
 * Task this exists to serve: real Senheng deal hubs (e.g. /hot-deals/,
 * /tv-clearance-promo/) are returning productsSeen=0 from the watcher's
 * existing server-HTML extraction. Before touching the watcher's
 * architecture (AI, browser automation, retailer-specific parsing), we need
 * to know WHY — is the page genuinely not a product collection, or does its
 * merchandise get populated client-side (React/Vue/Magento hydration,
 * an API call after load) in a way server-HTML extraction can never see?
 */

export type RenderingClassification =
  | "STATIC_PRODUCT_HTML"
  | "EMBEDDED_PRODUCT_STATE"
  | "LIKELY_CLIENT_RENDERED"
  | "NO_PRODUCT_COLLECTION";

export interface RenderingAssessment {
  classification: RenderingClassification;
  evidence: string[];
}

export interface EmbeddedDataAudit {
  evidenceFound: boolean;
  /**
   * Whether the EXISTING generic embedded-JSON extractor
   * (extract.ts's gatherEmbeddedJsonFacts, used by single-product-page
   * extraction) could safely reuse this evidence as-is. That function only
   * ever reads ONE top-level JSON object with a directly-present
   * title/price key — it does not walk into nested arrays of many
   * products, so a hub page's product LIST is structurally outside what it
   * looks for, even when the object shape it does find is
   * platform-neutral. Always false today: reported explicitly so this
   * diagnostic never overclaims a one-line fix that doesn't exist yet.
   */
  genericExtractorApplicable: boolean;
  note: string;
}

const APP_ROOT_CONTAINER_PATTERN = /<div[^>]*\bid\s*=\s*["'](root|app|__next|__nuxt)["']/i;
const REACT_MOUNT_PATTERN = /data-reactroot|data-react-helmet|data-server-rendered\s*=\s*["']false["']/i;

const HYDRATION_MARKERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /__NEXT_DATA__/, label: "__NEXT_DATA__ present (Next.js hydration payload)" },
  { pattern: /window\.__NUXT__|\b__NUXT__\s*=/, label: "__NUXT__ present (Nuxt hydration payload)" },
  { pattern: /__APOLLO_STATE__/, label: "__APOLLO_STATE__ present (Apollo GraphQL client cache)" },
  { pattern: /__INITIAL_STATE__/, label: "__INITIAL_STATE__ present (generic SPA hydration blob)" },
  { pattern: /Magento_Ui|data-mage-init|magento-init/i, label: "Magento/Adobe Commerce UI init data present" },
  { pattern: /window\.__remixContext/, label: "__remixContext present (Remix hydration payload)" },
];

/** Returns the FIRST matched literal API-shaped path, for a concrete evidence string — not every occurrence (a page can reference the same endpoint dozens of times). */
function findApiEndpointReference(html: string): string | null {
  if (/\/graphql\b/i.test(html)) {
    return "/graphql endpoint reference found in page markup/scripts";
  }

  const restMatch = html.match(/["'`](\/api\/[a-z0-9\-_/]*)["'`]/i);

  if (restMatch) {
    return `REST API endpoint reference found (${restMatch[1]})`;
  }

  return null;
}

function hasAppRootContainer(html: string): boolean {
  return APP_ROOT_CONTAINER_PATTERN.test(html) || REACT_MOUNT_PATTERN.test(html);
}

const EMBEDDED_JSON_SCRIPT_PATTERN = /<script\b[^>]*\btype\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;

function extractEmbeddedJsonBlocks(html: string): string[] {
  const blocks: string[] = [];
  let match: RegExpExecArray | null;

  EMBEDDED_JSON_SCRIPT_PATTERN.lastIndex = 0;

  while ((match = EMBEDDED_JSON_SCRIPT_PATTERN.exec(html)) !== null) {
    blocks.push(match[1]);
  }

  return blocks;
}

const PRODUCT_ARRAY_TITLE_KEYS = ["title", "name", "productName", "product_name", "productTitle", "product_title"];
const PRODUCT_ARRAY_PRICE_KEYS = [
  "price",
  "currentPrice",
  "current_price",
  "finalPrice",
  "final_price",
  "salePrice",
  "sale_price",
];

function looksLikeProductObject(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const obj = value as Record<string, unknown>;
  const hasTitle = PRODUCT_ARRAY_TITLE_KEYS.some((key) => typeof obj[key] === "string" && (obj[key] as string).trim().length > 0);
  const hasPrice = PRODUCT_ARRAY_PRICE_KEYS.some((key) => key in obj);

  return hasTitle && hasPrice;
}

interface WalkBudget {
  nodesVisited: number;
}

const MAX_WALK_DEPTH = 6;
const MAX_NODES_VISITED = 5000;

/** Bounded recursive search for an array of 2+ product-shaped objects anywhere in an already-`JSON.parse`d tree — never a regex scan of raw JS, never a scan of arbitrary numbers. */
function containsProductArray(node: unknown, depth: number, budget: WalkBudget): boolean {
  if (depth > MAX_WALK_DEPTH || budget.nodesVisited > MAX_NODES_VISITED) {
    return false;
  }

  budget.nodesVisited += 1;

  if (Array.isArray(node)) {
    if (node.filter(looksLikeProductObject).length >= 2) {
      return true;
    }

    return node.some((entry) => containsProductArray(entry, depth + 1, budget));
  }

  if (node !== null && typeof node === "object") {
    return Object.values(node as Record<string, unknown>).some((value) => containsProductArray(value, depth + 1, budget));
  }

  return false;
}

/**
 * Evidence strings for embedded (script/application JSON) product-array
 * state — the SAME evidence backs both the rendering classification
 * (EMBEDDED_PRODUCT_STATE) and the embedded-data audit below. Only
 * well-formed `<script type="application/json">` blocks are parsed via
 * `JSON.parse` (this also covers Next.js's `<script id="__NEXT_DATA__"
 * type="application/json">`, which is valid JSON); a malformed block is
 * skipped, never fails the whole scan.
 */
function findEmbeddedProductStateEvidence(html: string): string[] {
  const evidence: string[] = [];

  for (const block of extractEmbeddedJsonBlocks(html)) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(block);
    } catch {
      continue;
    }

    if (containsProductArray(parsed, 0, { nodesVisited: 0 })) {
      evidence.push("Embedded <script type=\"application/json\"> block contains an array of 2+ product-shaped objects (title/name + price key)");
      break;
    }
  }

  return evidence;
}

/**
 * Classifies how a watch page's merchandise is most likely populated, from
 * already-extracted evidence plus a conservative scan of the raw HTML.
 * Never guesses when evidence is insufficient — NO_PRODUCT_COLLECTION is
 * the honest "found nothing, on any signal" answer, not a forced guess at
 * client rendering.
 */
export function classifyWatchPageRendering(
  html: string,
  structuredProductCount: number,
  productLinkCount: number
): RenderingAssessment {
  if (structuredProductCount > 0 || productLinkCount > 0) {
    return {
      classification: "STATIC_PRODUCT_HTML",
      evidence: [
        `${structuredProductCount} structured JSON-LD Product/ItemList signal(s) and ${productLinkCount} product-classified link(s) found directly in server-rendered HTML`,
      ],
    };
  }

  const embeddedEvidence = findEmbeddedProductStateEvidence(html);

  if (embeddedEvidence.length > 0) {
    return { classification: "EMBEDDED_PRODUCT_STATE", evidence: embeddedEvidence };
  }

  const shellEvidence: string[] = [];

  if (hasAppRootContainer(html)) {
    shellEvidence.push("Application root/mount container present (e.g. #root, #app, #__next) with no product cards in server HTML");
  }

  for (const marker of HYDRATION_MARKERS) {
    if (marker.pattern.test(html)) {
      shellEvidence.push(marker.label);
    }
  }

  const apiReference = findApiEndpointReference(html);

  if (apiReference) {
    shellEvidence.push(apiReference);
  }

  if (shellEvidence.length > 0) {
    return { classification: "LIKELY_CLIENT_RENDERED", evidence: shellEvidence };
  }

  return {
    classification: "NO_PRODUCT_COLLECTION",
    evidence: ["No product markup, structured data, embedded product state, or app-shell/hydration markers detected"],
  };
}

/** Section 3's "embedded data audit" — reports whether structured product data already exists in script/application JSON, and whether the EXISTING generic embedded-JSON extractor could safely reuse it (see EmbeddedDataAudit's own doc: today, never). */
export function auditEmbeddedProductData(html: string): EmbeddedDataAudit {
  const evidence = findEmbeddedProductStateEvidence(html);

  if (evidence.length === 0) {
    return {
      evidenceFound: false,
      genericExtractorApplicable: false,
      note: "No embedded application/json script block contains a product-shaped array — nothing here for a generic embedded-JSON extractor to reuse.",
    };
  }

  return {
    evidenceFound: true,
    genericExtractorApplicable: false,
    note:
      "Embedded product-shaped JSON was found, but the existing generic embedded-JSON extractor " +
      "(extract.ts's gatherEmbeddedJsonFacts) only reads ONE top-level object with a directly-present " +
      "title/price key — it does not walk into nested arrays of many products, so it cannot safely reuse " +
      "this data as-is. A new, still platform-name-agnostic, recursive product-array extraction strategy " +
      "would be required — not implemented here.",
  };
}

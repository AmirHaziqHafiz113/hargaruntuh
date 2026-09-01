/**
 * Raw JSON-LD entity tally for the "Inspect Watch Page" admin diagnostic
 * (see inspect-watch-page.ts). Deliberately separate from
 * product-card-extractor.ts's own extractDealPageProductSignals: that
 * function reports DISTINCT, URL-deduped signals (what the watcher actually
 * acts on); this reports the RAW count of `Product`/`ItemList` nodes found
 * in the page's JSON-LD, including duplicates and nodes with no resolvable
 * URL — useful diagnostic evidence ("how much structured data is even here")
 * that the production extractor intentionally throws away. Pure — no
 * database, no network. Reuses extract.ts's own exported
 * extractJsonLdBlocks rather than a second `<script type="application/ld+json">`
 * regex scan.
 */

import { extractJsonLdBlocks } from "@/ingestion/adapters/web-crawl/extract";

export interface JsonLdEntityCounts {
  /** Every node with `"@type": "Product"` found anywhere in the page's JSON-LD (including ones nested under an ItemList's itemListElement), duplicates included. */
  productCount: number;
  /** Every node with `"@type": "ItemList"` found anywhere in the page's JSON-LD. */
  itemListCount: number;
}

const MAX_WALK_DEPTH = 8;

function hasSchemaType(node: unknown, type: string): boolean {
  if (node === null || typeof node !== "object") {
    return false;
  }

  const value = (node as Record<string, unknown>)["@type"];

  return typeof value === "string" ? value === type : Array.isArray(value) && value.includes(type);
}

function walk(node: unknown, counts: JsonLdEntityCounts, depth: number): void {
  if (depth > MAX_WALK_DEPTH) {
    return;
  }

  if (Array.isArray(node)) {
    for (const entry of node) {
      walk(entry, counts, depth + 1);
    }

    return;
  }

  if (node === null || typeof node !== "object") {
    return;
  }

  const obj = node as Record<string, unknown>;

  if (hasSchemaType(obj, "Product")) {
    counts.productCount += 1;
  }

  if (hasSchemaType(obj, "ItemList")) {
    counts.itemListCount += 1;
  }

  if (Array.isArray(obj["@graph"])) {
    walk(obj["@graph"], counts, depth + 1);
  }

  if (Array.isArray(obj.itemListElement)) {
    walk(obj.itemListElement, counts, depth + 1);
  }

  if ("item" in obj) {
    walk(obj.item, counts, depth + 1);
  }
}

/** Never throws — a malformed JSON-LD block is skipped, same posture as every other extraction step in this codebase. */
export function countJsonLdEntities(html: string): JsonLdEntityCounts {
  const counts: JsonLdEntityCounts = { productCount: 0, itemListCount: 0 };

  for (const block of extractJsonLdBlocks(html)) {
    try {
      walk(JSON.parse(block), counts, 0);
    } catch {
      // Malformed block — skip it, never fail the whole count.
    }
  }

  return counts;
}

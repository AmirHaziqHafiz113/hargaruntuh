/**
 * Variant safety. A Shopee page can list 10000mAh / 20000mAh / 25000mAh under one title while the stored price is
 * the cheapest variant; a retailer page can be a different capacity altogether. Prices of materially different
 * variants must never be compared as if identical, and an AMBIGUOUS variant must never become HIGH-quality evidence.
 *
 * Conservative by design — this never tries to "resolve" ambiguity to gain evidence coverage:
 *   exact_variant       every spec dimension both titles state agrees, and both state at least one
 *   likely_same_variant neither title states any comparable spec and identity is HIGH
 *   ambiguous_variant   one side states a spec the other omits, a title lists several values of one dimension
 *                       ("10000mAh/20000mAh"), or values only partly overlap
 *   unknown_variant     not enough information (missing title, or no specs and identity below HIGH)
 *   mismatched_variant  a dimension both titles state disagrees entirely  -> REJECTED outright
 */

import type { VariantVerdict } from "./types";

type Dimension = "mah" | "storage_gb" | "watt" | "inch" | "litre" | "kg" | "mp" | "hz" | "ml" | "pack";

const TOKEN = /(\d+(?:[.,]\d+)?)\s?(mah|tb|gb|kw|w|inches|inch|in|"|l|litre|liter|ml|kg|g|mp|hz|ghz|pcs|pack|packs|pc)\b/gi;

function normaliseNumber(raw: string): number {
  return Number(raw.replace(",", "."));
}

export function extractSpecs(title: string): Map<Dimension, Set<number>> {
  const specs = new Map<Dimension, Set<number>>();
  const add = (dimension: Dimension, value: number) => {
    if (!Number.isFinite(value) || value <= 0) return;
    const set = specs.get(dimension) ?? new Set<number>();

    set.add(Math.round(value * 1000) / 1000);
    specs.set(dimension, set);
  };

  for (const match of title.matchAll(TOKEN)) {
    const value = normaliseNumber(match[1]);
    const unit = match[2].toLowerCase();

    switch (unit) {
      case "mah": add("mah", value); break;
      case "gb": add("storage_gb", value); break;
      case "tb": add("storage_gb", value * 1000); break;
      case "w": add("watt", value); break;
      case "kw": add("watt", value * 1000); break;
      case "inch": case "inches": case "in": case '"': add("inch", value); break;
      case "l": case "litre": case "liter": add("litre", value); break;
      case "ml": add("ml", value); break;
      case "kg": add("kg", value); break;
      case "g": add("kg", value / 1000); break;
      case "mp": add("mp", value); break;
      case "hz": add("hz", value); break;
      case "ghz": add("hz", value * 1000); break;
      case "pcs": case "pc": case "pack": case "packs": add("pack", value); break;
      default: break;
    }
  }

  return specs;
}

const sameSet = (a: Set<number>, b: Set<number>): boolean => a.size === b.size && [...a].every((value) => b.has(value));

export function compareVariants(
  referenceTitle: string | null | undefined,
  observedTitle: string | null | undefined,
  identityConfidence: "HIGH" | "MEDIUM" | "LOW"
): VariantVerdict {
  if (!referenceTitle || !observedTitle) {
    return "unknown_variant";
  }

  const reference = extractSpecs(referenceTitle);
  const observed = extractSpecs(observedTitle);

  // A title that lists several values of ONE dimension is a multi-variant page: its price is "from" some variant.
  for (const values of [...reference.values(), ...observed.values()]) {
    if (values.size > 1) {
      return "ambiguous_variant";
    }
  }

  if (reference.size === 0 && observed.size === 0) {
    return identityConfidence === "HIGH" ? "likely_same_variant" : "unknown_variant";
  }

  let shared = 0;
  let oneSided = false;

  for (const dimension of new Set([...reference.keys(), ...observed.keys()])) {
    const a = reference.get(dimension);
    const b = observed.get(dimension);

    if (!a || !b) {
      oneSided = true;
      continue;
    }

    if (!sameSet(a, b)) {
      // Disjoint values of a dimension both titles state = a materially different variant.
      return "mismatched_variant";
    }

    shared += 1;
  }

  if (oneSided) {
    return "ambiguous_variant";
  }

  return shared > 0 ? "exact_variant" : "unknown_variant";
}

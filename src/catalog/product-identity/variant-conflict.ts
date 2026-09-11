/**
 * Hard variant-conflict detection (task Part C Level 3). Pure, deterministic
 * — a conflict found here MUST NEVER be overridden by title similarity or
 * AI (task section 5: "AI MUST NOT override... hard variant conflicts").
 */

import type { NormalizedProductIdentity } from "./tokens";

export interface VariantConflict {
  conflict: boolean;
  reasons: string[];
}

/** True when both sides mention the SAME unit but a DIFFERENT value (e.g. "55 inch" vs "65 inch"). A unit mentioned by only one side is never treated as conflicting — absence of a spec is not evidence of a different product. */
function hasUnitValueConflict(a: NormalizedProductIdentity, b: NormalizedProductIdentity): string[] {
  const reasons: string[] = [];
  const byUnitA = new Map<string, Set<number>>();

  for (const token of a.variantTokens) {
    const set = byUnitA.get(token.unit) ?? new Set<number>();

    set.add(token.value);
    byUnitA.set(token.unit, set);
  }

  const byUnitB = new Map<string, Set<number>>();

  for (const token of b.variantTokens) {
    const set = byUnitB.get(token.unit) ?? new Set<number>();

    set.add(token.value);
    byUnitB.set(token.unit, set);
  }

  for (const [unit, valuesA] of byUnitA) {
    const valuesB = byUnitB.get(unit);

    if (!valuesB) continue;

    const overlaps = Array.from(valuesA).some((value) => valuesB.has(value));

    if (!overlaps) {
      reasons.push(`${unit}: ${Array.from(valuesA).join("/")} vs ${Array.from(valuesB).join("/")}`);
    }
  }

  return reasons;
}

/**
 * Detects a hard, factual variant conflict between two normalized
 * identities — capacity/size/storage/RAM/power mismatch, pack-quantity
 * mismatch, or generation mismatch (task section 4 Level 3, section 18's
 * edge cases). A conflict here means the two identities can NEVER be the
 * same canonical product, regardless of how similar their titles read.
 */
export function detectVariantConflict(a: NormalizedProductIdentity, b: NormalizedProductIdentity): VariantConflict {
  const reasons = hasUnitValueConflict(a, b);

  if (a.packQuantity !== null && b.packQuantity !== null && a.packQuantity !== b.packQuantity) {
    reasons.push(`pack quantity: ${a.packQuantity} vs ${b.packQuantity}`);
  }

  if (a.generation !== null && b.generation !== null && a.generation !== b.generation) {
    reasons.push(`generation: ${a.generation} vs ${b.generation}`);
  }

  return { conflict: reasons.length > 0, reasons };
}

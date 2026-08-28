/**
 * Pure target-price validation for price alerts. No database.
 */

export type TargetPriceValidationResult = { ok: true; targetPrice: number } | { ok: false; reason: string };

/**
 * A target price must be a finite number strictly greater than 0 — this
 * task's own rule. Deliberately does NOT compare against the current price:
 * "target may be below or equal to current price" is explicit — a target
 * already met is valid input, just one whose UI explanation differs (see
 * describeTargetPriceStatus below), never a validation error.
 */
export function validateTargetPrice(raw: number): TargetPriceValidationResult {
  if (!Number.isFinite(raw)) {
    return { ok: false, reason: "Target price must be a number." };
  }

  if (raw <= 0) {
    return { ok: false, reason: "Target price must be greater than RM0." };
  }

  return { ok: true, targetPrice: raw };
}

export type TargetPriceStatus =
  | { alreadyMet: true }
  | { alreadyMet: false };

/** Whether a validated target is already met by the product's current price — purely informational for the creation UI ("explain if target is already met"), never itself a validation failure. */
export function describeTargetPriceStatus(targetPrice: number, currentPrice: number): TargetPriceStatus {
  return { alreadyMet: currentPrice <= targetPrice };
}

/**
 * The ONE place that decides how good a market price observation is as evidence. Centralised so retailer trust,
 * identity, variant and freshness are weighed identically everywhere (cache reads, refresh jobs, admin views).
 *
 *   HIGH    official/authorised source or highly trusted retailer  + exact product (HIGH identity)
 *           + reliable variant (exact/likely_same) + fresh
 *   MEDIUM  trusted (established or authorised) retailer + at least MEDIUM identity + non-ambiguous variant + fresh
 *   LOW     everything else that is still usable as CONTEXT: marketplace seller pages, unknown retailers,
 *           ambiguous/unknown variant, stale. LOW evidence informs analysis but can never justify automation.
 *   rejected  LOW identity, a mismatched variant, no usable price/URL, out of stock.
 */

import { MARKET } from "./config";
import type { EvidenceQuality, ObservationInput, QualifiedObservation, RejectedObservation, VariantVerdict } from "./types";

const DAY_MS = 86_400_000;

export function observationAgeDays(observedAt: string, now: Date): number {
  return Math.max(0, (now.getTime() - Date.parse(observedAt)) / DAY_MS);
}

export function isFresh(observation: Pick<ObservationInput, "observedAt" | "isOfficialRrp">, now: Date): boolean {
  const limit = observation.isOfficialRrp ? MARKET.RRP_FRESH_DAYS : MARKET.FRESH_DAYS;

  return observationAgeDays(observation.observedAt, now) <= limit;
}

export function classifyObservation(observation: ObservationInput, now: Date): { quality: EvidenceQuality } | { rejected: string[] } {
  const reasons: string[] = [];

  if (!observation.url || observation.url.trim() === "") reasons.push("no source URL");
  if (!Number.isFinite(observation.price) || observation.price <= 0) reasons.push("no usable price");
  if (observation.availability === "out_of_stock") reasons.push("out of stock");
  if (observation.identityConfidence === "LOW") reasons.push("product identity not confident");
  if (!Number.isFinite(Date.parse(observation.observedAt))) reasons.push("no observation time");

  if (reasons.length > 0) {
    return { rejected: reasons };
  }

  const fresh = isFresh(observation, now);
  const variantReliable = observation.variantSafety === "exact_variant" || observation.variantSafety === "likely_same_variant";
  const trusted = observation.sourceType === "OFFICIAL_MY_RRP" || observation.sourceType === "AUTHORIZED_RETAILER" || observation.sourceType === "ESTABLISHED_RETAILER";

  if (!fresh || !variantReliable || !trusted) {
    return { quality: "LOW" };
  }

  const highlyTrusted = observation.sourceType === "OFFICIAL_MY_RRP" || observation.sourceType === "AUTHORIZED_RETAILER";

  if (highlyTrusted && observation.identityConfidence === "HIGH") {
    return { quality: "HIGH" };
  }

  return { quality: "MEDIUM" };
}

/** Splits observations into accepted-with-quality and rejected-with-reasons. A mismatched variant is rejected by the caller via `variantVerdict`. */
export function qualifyObservations(
  inputs: ReadonlyArray<ObservationInput & { variantVerdict?: VariantVerdict }>,
  now: Date
): { qualified: QualifiedObservation[]; rejected: RejectedObservation[] } {
  const qualified: QualifiedObservation[] = [];
  const rejected: RejectedObservation[] = [];

  for (const input of inputs) {
    if (input.variantVerdict === "mismatched_variant") {
      rejected.push({ url: input.url, hostname: input.hostname, price: input.price, reasons: ["different product variant"] });
      continue;
    }

    const result = classifyObservation(input, now);

    if ("rejected" in result) {
      rejected.push({ url: input.url, hostname: input.hostname, price: input.price, reasons: result.rejected });
      continue;
    }

    qualified.push({ ...input, quality: result.quality, ageDays: observationAgeDays(input.observedAt, now) });
  }

  return { qualified, rejected };
}

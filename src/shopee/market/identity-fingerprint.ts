/**
 * Deterministic identity fingerprints for the DeepSeek product-match cache
 * (task Part B section 16). Two separate fingerprints, matching the task's
 * own framing exactly:
 *
 *   sourceIdentityFingerprint — the Shopee/query side: brand/model/
 *     modelNumber/variant/category. Deliberately NOT keyed by URL or raw
 *     title (either can be re-worded without the product changing).
 *   candidateIdentityFingerprint — the retailer candidate side: its
 *     fetched page title, normalized (trimmed/lowercased/whitespace-
 *     collapsed) so incidental formatting differences don't change it.
 *
 * A previous AI match decision is only ever reused when BOTH fingerprints
 * still match exactly — either changing means DeepSeek may run again (task:
 * "If either fingerprint changes: DeepSeek may run again").
 */

import { createHash } from "node:crypto";

function hash(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export interface SourceIdentityFields {
  brand: string | null;
  model: string | null;
  modelNumber?: string | null;
  variant?: string | null;
  category?: string | null;
}

export function computeSourceIdentityFingerprint(identity: SourceIdentityFields): string {
  const canonical = {
    brand: identity.brand ? normalize(identity.brand) : null,
    model: identity.model ? normalize(identity.model) : null,
    modelNumber: identity.modelNumber ? normalize(identity.modelNumber) : null,
    variant: identity.variant ? normalize(identity.variant) : null,
    category: identity.category ? normalize(identity.category) : null,
  };

  return hash(JSON.stringify(canonical));
}

export function computeCandidateIdentityFingerprint(candidateTitle: string): string {
  return hash(normalize(candidateTitle));
}

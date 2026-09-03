/**
 * AI DealVerifier decision persistence — the schema this codebase's own
 * architecture audit STOPPED short of adding a migration for (see the Step 1
 * Verifier-hardening report), now backed by `listings.ai_verification`
 * (0024_listings_ai_verification.sql). Pure — no database, no network; the
 * actual read/write lives in src/deals/website-repository.ts.
 *
 * This is the SOURCE OF TRUTH for AI dedupe (Step 1 Verifier-hardening
 * follow-up 2) — never the scalar current_price/original_price/stock_status
 * columns, which only ever prove "the fact hasn't changed", never "AI
 * already looked at this fact and what it said". Factual price persistence
 * (src/ingestion/repository.ts) and AI-decision persistence (this file) are
 * deliberately separate concerns, written by separate code paths, so that
 * neither can be mistaken for the other.
 */

export const AI_VERIFICATION_STATE_VERSION = 1;

export const AI_VERIFIER_PERSISTED_VERDICTS = ["VERIFIED", "UNCERTAIN", "INVALID", "AI_UNAVAILABLE"] as const;
export type AiVerifierPersistedVerdict = (typeof AI_VERIFIER_PERSISTED_VERDICTS)[number];

/**
 * Small, versioned, safe-to-log JSON — never a raw prompt, raw HTML,
 * credentials, or a full AI response. `confidence`/`provider`/`model` are
 * null exactly when the verdict is AI_UNAVAILABLE (no real model response to
 * report). `nextEligibleAt` is null exactly when `verdict === "VERIFIED"` —
 * a VERIFIED listing has no cooldown, it is simply skipped for as long as
 * the fingerprint stays identical (see evaluateAiVerifierEligibility).
 */
export interface AiVerificationState {
  version: number;
  /** The exact computeDealEvidenceFingerprint() value the decision below was based on. */
  fingerprint: string;
  verdict: AiVerifierPersistedVerdict;
  confidence: number | null;
  reason: string;
  verifiedAt: string;
  nextEligibleAt: string | null;
  provider: string | null;
  model: string | null;
}

const MAX_PERSISTED_REASON_LENGTH = 300;

function isPersistedVerdict(value: unknown): value is AiVerifierPersistedVerdict {
  return typeof value === "string" && (AI_VERIFIER_PERSISTED_VERDICTS as readonly string[]).includes(value);
}

function isIsoDateString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !Number.isNaN(new Date(value).getTime());
}

/**
 * Defensive by design (migration-safety requirement): a fresh column
 * ('{}'::jsonb default), a legacy/decoded null, or any malformed/unexpected
 * shape all return null here — "no prior AI verification" — rather than
 * ever throwing or crashing the watcher. Only a value written by
 * buildAiVerificationState() below (or an identical future-compatible
 * shape) is ever accepted.
 */
export function parseAiVerificationState(raw: unknown): AiVerificationState | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;

  if (record.version !== AI_VERIFICATION_STATE_VERSION) {
    return null;
  }

  if (typeof record.fingerprint !== "string" || record.fingerprint.length === 0) {
    return null;
  }

  if (!isPersistedVerdict(record.verdict)) {
    return null;
  }

  if (typeof record.reason !== "string") {
    return null;
  }

  if (!isIsoDateString(record.verifiedAt)) {
    return null;
  }

  if (record.nextEligibleAt !== null && !isIsoDateString(record.nextEligibleAt)) {
    return null;
  }

  const confidence = typeof record.confidence === "number" && Number.isFinite(record.confidence) ? record.confidence : null;
  const provider = typeof record.provider === "string" ? record.provider : null;
  const model = typeof record.model === "string" ? record.model : null;

  return {
    version: AI_VERIFICATION_STATE_VERSION,
    fingerprint: record.fingerprint,
    verdict: record.verdict,
    confidence,
    reason: record.reason,
    verifiedAt: record.verifiedAt,
    nextEligibleAt: record.nextEligibleAt as string | null,
    provider,
    model,
  };
}

export interface BuildAiVerificationStateInput {
  fingerprint: string;
  verdict: AiVerifierPersistedVerdict;
  confidence: number | null;
  reason: string;
  verifiedAt: Date;
  /** Null for VERIFIED (no cooldown — see this file's own doc); a future Date for every other verdict. */
  nextEligibleAt: Date | null;
  provider: string | null;
  model: string | null;
}

/** The one place an AiVerificationState is actually constructed — bounds `reason` the same way the verifier's own MAX_VERIFIER_REASON_LENGTH does, so a persisted decision is always small and safe to log/display. */
export function buildAiVerificationState(input: BuildAiVerificationStateInput): AiVerificationState {
  const reason = input.reason.length > MAX_PERSISTED_REASON_LENGTH ? `${input.reason.slice(0, MAX_PERSISTED_REASON_LENGTH - 1)}…` : input.reason;

  return {
    version: AI_VERIFICATION_STATE_VERSION,
    fingerprint: input.fingerprint,
    verdict: input.verdict,
    confidence: input.confidence,
    reason,
    verifiedAt: input.verifiedAt.toISOString(),
    nextEligibleAt: input.nextEligibleAt ? input.nextEligibleAt.toISOString() : null,
    provider: input.provider,
    model: input.model,
  };
}

export type AiVerifierEligibilityReason = "no_prior_state" | "fingerprint_changed" | "retry_due" | "skip_verified" | "retry_deferred";

export type AiVerifierEligibility =
  | { eligible: true; reason: "no_prior_state" | "fingerprint_changed" | "retry_due" }
  | { eligible: false; reason: "skip_verified" | "retry_deferred"; nextEligibleAt: string | null };

/**
 * Deterministic eligibility (Step 1 Verifier-hardening follow-up 2, "WHEN TO
 * CALL DEALVERIFIER"):
 *
 *   no stored state           -> eligible (cold start)
 *   fingerprint changed       -> eligible, UNCONDITIONALLY (a changed fact
 *                                always bypasses every cooldown below)
 *   same fingerprint:
 *     verdict === VERIFIED    -> never eligible again until the fingerprint
 *                                itself changes (no cooldown — the evidence
 *                                was already semantically confirmed)
 *     verdict !== VERIFIED    -> eligible only once now >= nextEligibleAt
 *                                (UNCERTAIN/INVALID/AI_UNAVAILABLE all use
 *                                this SAME cooldown mechanism — they differ
 *                                only in which duration was persisted when
 *                                the decision was made, see website-
 *                                candidate.ts's own retry-hours constants)
 *
 * Pure — takes `now` explicitly so callers/tests never depend on real wall
 * clock time.
 */
export function evaluateAiVerifierEligibility(now: Date, newFingerprint: string, stored: AiVerificationState | null): AiVerifierEligibility {
  if (stored === null) {
    return { eligible: true, reason: "no_prior_state" };
  }

  if (stored.fingerprint !== newFingerprint) {
    return { eligible: true, reason: "fingerprint_changed" };
  }

  if (stored.verdict === "VERIFIED") {
    return { eligible: false, reason: "skip_verified", nextEligibleAt: null };
  }

  if (stored.nextEligibleAt === null || now.getTime() >= new Date(stored.nextEligibleAt).getTime()) {
    return { eligible: true, reason: "retry_due" };
  }

  return { eligible: false, reason: "retry_deferred", nextEligibleAt: stored.nextEligibleAt };
}

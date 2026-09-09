/**
 * Deterministic, rule-based social caption generator. NO external AI API —
 * every word comes from a fixed template filled in with actual stored deal
 * facts (src/lib/format.ts's own formatPrice(), never a re-implementation).
 *
 * -----------------------------------------------------------------------------
 * Factual-honesty rules — read before changing
 * -----------------------------------------------------------------------------
 * This generator must never:
 *   - invent urgency ("hurry", "today only", ...) — CaptionFacts has no
 *     concept of a countdown, so there is nothing to phrase that way.
 *   - claim "lowest ever" — this generator has no price-history input at all;
 *     that claim would need real price analytics proving it, which does not
 *     exist yet. Omitted entirely rather than guessed.
 *   - claim limited stock — CaptionFacts carries no stock signal.
 *   - fabricate ratings/sold counts — not part of CaptionFacts.
 *   - promise availability — the call to action is phrased as "check the
 *     latest price", never "in stock" or "available now".
 *   - imply marketplace endorsement — the marketplace name is stated only as
 *     a plain fact of where the listing is sold, never as an endorser of
 *     Cheapskit.
 *   - use any price other than the ones actually passed in `facts`.
 */

import { formatPrice } from "@/lib/format";

import type { SocialPlatform } from "./types";

const MAX_TITLE_LENGTH = 120;

/**
 * X's practical per-post limit (the standard, non-subscriber limit — the
 * one every visitor's post is actually bound by; this generator does not
 * assume a Premium/verified account with the extended limit). Threads'
 * limit is more generous ("slightly more conversational room" per this
 * task) — both are enforced as a hard final truncation, never merely
 * assumed to fit.
 */
const X_MAX_LENGTH = 280;
const X_TITLE_MAX_LENGTH = 60;
const THREADS_MAX_LENGTH = 500;

export interface CaptionFacts {
  productTitle: string;
  currentPrice: number;
  /** The deal's stored "was" price. Only rendered when it is genuinely higher than currentPrice — never a "was" price that isn't actually a drop. */
  referencePrice: number | null;
  discountPercent: number | null;
  savingsAmount: number | null;
  marketplaceName: string;
  destinationUrl: string;
}

function truncateTitle(title: string, maxLength: number = MAX_TITLE_LENGTH): string {
  return title.length > maxLength ? `${title.slice(0, maxLength - 1).trimEnd()}…` : title;
}

/** Defensive final backstop for a whole assembled caption — every channel's own body/title truncation should already keep it under `maxLength`, but this guarantees it regardless (e.g. an unusually long destination URL). */
function truncateCaption(caption: string, maxLength: number): string {
  return caption.length > maxLength ? `${caption.slice(0, maxLength - 1).trimEnd()}…` : caption;
}

/** True only when the reference price is a genuine, renderable drop — guards against showing a "was" price that is equal to or below the current one. */
function hasGenuineDrop(facts: CaptionFacts): boolean {
  return (
    facts.referencePrice !== null &&
    facts.referencePrice > facts.currentPrice &&
    facts.savingsAmount !== null &&
    facts.savingsAmount > 0 &&
    facts.discountPercent !== null &&
    facts.discountPercent > 0
  );
}

/**
 * Social Publishing Queue (task sections 6/7): "several local templates so
 * posts do not all look identical" + "rotate templates deterministically."
 * Purely a different OPENING FRAME — every factual-honesty rule below
 * (hasGenuineDrop, truncation, the exact numbers rendered) is completely
 * unchanged and shared by every variant; only the headline/prefix wording
 * differs. Variant 0 is byte-for-byte the ORIGINAL, only-ever-existing
 * behaviour — every caller that does not pass a variant (every existing
 * call site: the manual "Generate Social Post" action, the automatic
 * deal -> social pipeline) is completely unaffected by this addition.
 */
export const CAPTION_VARIANT_COUNT = 3;

/** Wraps any integer (including negative) into `[0, CAPTION_VARIANT_COUNT)` — deterministic, no randomness, no DeepSeek call. */
export function normalizeCaptionVariant(variant: number): number {
  return ((Math.trunc(variant) % CAPTION_VARIANT_COUNT) + CAPTION_VARIANT_COUNT) % CAPTION_VARIANT_COUNT;
}

const VARIANT_HEADLINES: ReadonlyArray<{ drop: string; noDrop: string }> = [
  { drop: "PRICE DROP", noDrop: "DEAL SPOTLIGHT" },
  { drop: "DEAL FOUND", noDrop: "DEAL FOUND" },
  { drop: "WORTH CHECKING", noDrop: "WORTH CHECKING" },
];

/** Only variants 1+ get a short prefix line on the space-constrained X builder — variant 0 stays exactly as it always has (no prefix line at all), so every existing X caption test/byte shape is unaffected. */
const VARIANT_X_PREFIXES: ReadonlyArray<string | null> = [null, "Deal found:", "Worth checking:"];

/** The platform-agnostic factual body every channel shares — differences between channels are layered on in buildCaption below. */
function buildBodyLines(facts: CaptionFacts, variant: number): string[] {
  const genuineDrop = hasGenuineDrop(facts);
  const headline = VARIANT_HEADLINES[normalizeCaptionVariant(variant)];
  const lines: string[] = [];

  lines.push(genuineDrop ? headline.drop : headline.noDrop);
  lines.push("");
  lines.push(truncateTitle(facts.productTitle));
  lines.push("");

  if (genuineDrop) {
    // hasGenuineDrop() already proved these are non-null.
    lines.push(`Was ${formatPrice(facts.referencePrice as number)}`);
    lines.push(`Now ${formatPrice(facts.currentPrice)}`);
    lines.push(
      `Save ${formatPrice(facts.savingsAmount as number)} (${Math.round(facts.discountPercent as number)}% off)`
    );
  } else {
    lines.push(`Now ${formatPrice(facts.currentPrice)}`);
  }

  lines.push("");
  lines.push(`Via ${facts.marketplaceName} · Cheapskit`);
  lines.push("");
  lines.push("Check the latest price:");
  lines.push(facts.destinationUrl);

  return lines;
}

/** A short, deterministic, alphanumeric-only hashtag fragment — never punctuation/emoji that could break a platform's hashtag parsing. */
function toHashtagFragment(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9]/g, "");

  return cleaned.length > 0 ? cleaned : "Cheapskit";
}

/**
 * Channel-aware formatting for the five channels that share the generic,
 * unbounded-length body (buildBodyLines) — X and Threads are handled by
 * their own dedicated, length-bounded builders below instead (see
 * generateCaption), since both need a genuinely more compact shape, not
 * just a different footer.
 */
function appendChannelFooter(
  bodyLines: string[],
  platform: Exclude<SocialPlatform, "x" | "threads">,
  facts: CaptionFacts
): string[] {
  switch (platform) {
    case "instagram":
    case "tiktok":
      return [...bodyLines, "", `#Cheapskit #${toHashtagFragment(facts.marketplaceName)} #Deals`];
    case "facebook":
    case "telegram":
      return bodyLines;
  }
}

/** One compact factual price line — "Was X → Now Y (Z% off, save W)", or just "Now Y" when there is no genuine drop. Same numbers buildBodyLines renders, just on one line for the space-constrained X/Threads builders. */
function buildCompactPriceLine(facts: CaptionFacts): string {
  if (!hasGenuineDrop(facts)) {
    return `Now ${formatPrice(facts.currentPrice)}`;
  }

  // hasGenuineDrop() already proved these are non-null.
  return `Was ${formatPrice(facts.referencePrice as number)} → Now ${formatPrice(facts.currentPrice)} (${Math.round(facts.discountPercent as number)}% off, save ${formatPrice(facts.savingsAmount as number)})`;
}

/**
 * X: "respect practical character limits, compact copy" (task section 6) —
 * a shorter title truncation, one price line instead of three, one
 * restrained hashtag, and a hard final truncation to X_MAX_LENGTH as a
 * defensive backstop (never trusted to fit just because the pieces above
 * usually do).
 */
function buildXCaption(facts: CaptionFacts, variant: number): string {
  const prefix = VARIANT_X_PREFIXES[normalizeCaptionVariant(variant)];
  const lines = [
    ...(prefix ? [prefix] : []),
    truncateTitle(facts.productTitle, X_TITLE_MAX_LENGTH),
    buildCompactPriceLine(facts),
    facts.destinationUrl,
    `#Cheapskit #${toHashtagFragment(facts.marketplaceName)}`,
  ];

  return truncateCaption(lines.join("\n"), X_MAX_LENGTH);
}

/**
 * Threads: "slightly more conversational room, same factual restrictions"
 * (task section 6) — reuses the same generic body every other
 * non-space-constrained channel shares (buildBodyLines), with its own
 * hashtag footer and a hard final truncation to THREADS_MAX_LENGTH, which
 * X's own tighter 280-char builder does not need to share.
 */
function buildThreadsCaption(facts: CaptionFacts, variant: number): string {
  const lines = [...buildBodyLines(facts, variant), "", `#Cheapskit #${toHashtagFragment(facts.marketplaceName)} #Deals`];

  return truncateCaption(lines.join("\n"), THREADS_MAX_LENGTH);
}

/**
 * The one entry point: a complete, ready-to-review caption for `platform`,
 * built entirely from `facts`. Never a second caption generator per
 * platform — X/Threads reuse the same CaptionFacts/hasGenuineDrop/
 * toHashtagFragment building blocks as every other channel, just assembled
 * more compactly.
 *
 * `variant` (Social Publishing Queue, task section 7) selects which of
 * CAPTION_VARIANT_COUNT deterministic opening frames to use — defaults to 0,
 * the ORIGINAL and only-ever-existing behaviour, so every pre-existing
 * caller (which never passes this argument) is byte-for-byte unaffected.
 */
export function generateCaption(facts: CaptionFacts, platform: SocialPlatform, variant = 0): string {
  if (platform === "x") {
    return buildXCaption(facts, variant);
  }

  if (platform === "threads") {
    return buildThreadsCaption(facts, variant);
  }

  return appendChannelFooter(buildBodyLines(facts, variant), platform, facts).join("\n");
}

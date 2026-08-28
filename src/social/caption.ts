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

function truncateTitle(title: string): string {
  return title.length > MAX_TITLE_LENGTH ? `${title.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : title;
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

/** The platform-agnostic factual body every channel shares — differences between channels are layered on in buildCaption below. */
function buildBodyLines(facts: CaptionFacts): string[] {
  const genuineDrop = hasGenuineDrop(facts);
  const lines: string[] = [];

  lines.push(genuineDrop ? "PRICE DROP" : "DEAL SPOTLIGHT");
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
 * Channel-aware formatting — for now, just whether a hashtag footer line is
 * appended, since that is the one real difference between these five
 * channels' caption conventions at this MVP stage. Every channel shares the
 * exact same factual body; nothing about the FACTS changes per platform.
 */
function appendChannelFooter(bodyLines: string[], platform: SocialPlatform, facts: CaptionFacts): string[] {
  switch (platform) {
    case "instagram":
    case "tiktok":
    case "x":
      return [...bodyLines, "", `#Cheapskit #${toHashtagFragment(facts.marketplaceName)} #Deals`];
    case "facebook":
    case "telegram":
      return bodyLines;
  }
}

/** The one entry point: a complete, ready-to-review caption for `platform`, built entirely from `facts`. */
export function generateCaption(facts: CaptionFacts, platform: SocialPlatform): string {
  return appendChannelFooter(buildBodyLines(facts), platform, facts).join("\n");
}

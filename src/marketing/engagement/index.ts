/**
 * Reply / engagement FOUNDATION (Stage 12). Preview-only: this module classifies an incoming mention/reply,
 * proposes a reply from verified facts, and runs it through a moderation guard — and then stops. There is NO polling
 * of any platform, NO inbound webhook and NO publishing path here: `publishReply` always resolves to "disabled".
 *
 *   incoming interaction -> classify -> propose (verified facts only) -> guard (moderation + claim validation) -> publish (disabled)
 *
 * When autonomous replies are built later, only `publishReply` and an ingestion source need to be added.
 */

import { validateCopy, type ClaimFacts } from "../claims";
import type { MarketingPlatform } from "../types";

export interface IncomingInteraction {
  platform: MarketingPlatform;
  id: string;
  authorHandle: string;
  text: string;
  /** The Cheapskit post this replies to, when known. */
  inReplyToPostId: string | null;
  receivedAt: string;
}

export type InteractionKind = "price_question" | "availability_question" | "where_to_buy" | "praise" | "complaint" | "spam" | "other";

const SPAM = /(https?:\/\/|\bdm me\b|whatsapp me|follow back|giveaway|crypto|forex|earn \$|\bcasino\b|telegram\.me|t\.me\/)/i;
const COMPLAINT = /(scam|fake|rip[- ]?off|cheat|terrible|worst|refund|never (arrived|received)|not (working|genuine|original)|report)/i;
const PRICE = /(how much|what'?s the price|price\??$|harga|berapa|still (rm|\d)|cheaper)/i;
const STOCK = /(in stock|available|still have|ada stok|stok|sold out|habis)/i;
const WHERE = /(where (to|can i) buy|link\??|which (shop|store|retailer)|beli kat mana|mana nak beli)/i;
const PRAISE = /(thanks|thank you|terima kasih|great deal|nice|good find|love this|helpful)/i;

/** Deterministic classification — spam and complaints are detected first because they must never get a public reply. */
export function classifyInteraction(text: string): InteractionKind {
  if (SPAM.test(text)) return "spam";
  if (COMPLAINT.test(text)) return "complaint";
  if (STOCK.test(text)) return "availability_question";
  if (WHERE.test(text)) return "where_to_buy";
  if (PRICE.test(text)) return "price_question";
  if (PRAISE.test(text)) return "praise";

  return "other";
}

export interface ReplyFacts {
  productName: string;
  claim: ClaimFacts;
  destinationUrl: string;
}

export type ReplyProposal =
  | { status: "proposed"; kind: InteractionKind; text: string; guard: ReplyGuardResult }
  | { status: "no_reply"; kind: InteractionKind; reason: string };

export interface ReplyGuardResult {
  approved: boolean;
  violations: string[];
}

const MAX_REPLY_LENGTH = 240;
const BLOCKED_REPLY_WORDS = /(scam|stupid|idiot|guarantee|promise|refund|legal|sue)/i;

/** Moderation + factual guard on a proposed reply. Reuses the same claim validator as posts. */
export function guardReply(text: string, claim: ClaimFacts): ReplyGuardResult {
  const violations: string[] = [];
  const validation = validateCopy(text, { ...claim, platform: claim.platform });

  for (const violation of validation.violations) {
    // The 280/500 limits are post limits; replies use a tighter one checked below.
    if (violation.code !== "too_long") violations.push(violation.code);
  }

  if (text.length > MAX_REPLY_LENGTH) violations.push("reply_too_long");
  if (BLOCKED_REPLY_WORDS.test(text)) violations.push("blocked_wording");

  return { approved: violations.length === 0, violations };
}

/** Builds a preview reply from verified facts only. Never invents availability, shipping, vouchers or guarantees. */
export function proposeReply(interaction: IncomingInteraction, facts: ReplyFacts | null): ReplyProposal {
  const kind = classifyInteraction(interaction.text);

  if (kind === "spam") return { status: "no_reply", kind, reason: "Spam is never answered." };
  if (kind === "complaint") return { status: "no_reply", kind, reason: "Complaints are routed to a human; no automatic public reply." };
  if (kind === "other") return { status: "no_reply", kind, reason: "No safe templated reply for this message." };
  if (!facts) return { status: "no_reply", kind, reason: "No verified deal facts are linked to this conversation." };

  const price = `RM${facts.claim.currentPrice.toLocaleString("en-MY", { maximumFractionDigits: 2 })}`;
  let text: string;

  switch (kind) {
    case "price_question":
      text = `Cheapskit last saw it at ${price}. Prices can change, so check the latest here: ${facts.destinationUrl}`;
      break;
    case "availability_question":
      text = `We can't confirm live stock from here. Check current availability and price here: ${facts.destinationUrl}`;
      break;
    case "where_to_buy":
      text = `Here's the page with the current offer: ${facts.destinationUrl}`;
      break;
    case "praise":
      text = `Thanks! Glad it helps. Latest price here: ${facts.destinationUrl}`;
      break;
  }

  const guard = guardReply(text, facts.claim);

  return guard.approved ? { status: "proposed", kind, text, guard } : { status: "no_reply", kind, reason: `Guard rejected the proposed reply (${guard.violations.join(", ")}).` };
}

/** Replies stay disabled in Stage 12 regardless of any flag. */
export function isEngagementReplyPublishingEnabled(): false {
  return false;
}

export async function publishReply(): Promise<{ status: "disabled"; reason: string }> {
  return { status: "disabled", reason: "Autonomous public replies are not enabled in this release (preview only)." };
}

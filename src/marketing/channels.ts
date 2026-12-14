/**
 * Channel registry: the one place a platform is described to the engine. The core (eligibility, score, angle, fatigue,
 * schedule, claims) never mentions a platform by name — adding Facebook/Telegram later means a renderer + an entry here
 * (and a publisher in src/social/providers), nothing in the core.
 */

import { MARKETING } from "./config";
import { renderThreads } from "./render/threads";
import { renderX } from "./render/x";
import type { CopyInput } from "./render/shared";
import type { MarketingPlatform } from "./types";

export interface MarketingChannel {
  platform: MarketingPlatform;
  label: string;
  maxLength: number;
  /** Tone guidance given to the AI phrasing step. */
  tone: string;
  render: (input: CopyInput, variant?: number) => string;
}

export const MARKETING_CHANNELS: Record<MarketingPlatform, MarketingChannel> = {
  x: { platform: "x", label: "X", maxLength: MARKETING.X_MAX_LENGTH, tone: "concise, direct, deal-first, quick to scan, no filler", render: renderX },
  threads: { platform: "threads", label: "Threads", maxLength: MARKETING.THREADS_MAX_LENGTH, tone: "conversational, a little explanatory, still short", render: renderThreads },
};

/** Platforms the automated engine plans for today. */
export const ACTIVE_MARKETING_PLATFORMS: readonly MarketingPlatform[] = ["x", "threads"];

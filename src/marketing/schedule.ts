/**
 * Deterministic scheduling policy: POST_NOW / SCHEDULE / SKIP per platform. Pure — the caller supplies the platform's
 * already-occupied slots (existing scheduled/published times). Posting hours are Asia/Kuala_Lumpur (UTC+8, no DST).
 * Nothing here publishes anything; the output is a suggested time stored with the candidate for an admin to approve.
 */

import { MARKETING } from "./config";
import type { ScheduleDecision } from "./types";

const MIN_MS = 60_000;
const MYT_OFFSET_MS = 8 * 3_600_000;

function mytHour(ms: number): number {
  return new Date(ms + MYT_OFFSET_MS).getUTCHours();
}

export function isInPostingWindow(ms: number): boolean {
  const hour = mytHour(ms);

  return hour >= MARKETING.SCHEDULE.WINDOW_START_HOUR_MYT && hour < MARKETING.SCHEDULE.WINDOW_END_HOUR_MYT;
}

function mytDayKey(ms: number): string {
  return new Date(ms + MYT_OFFSET_MS).toISOString().slice(0, 10);
}

export interface ScheduleInput {
  now: Date;
  score: number;
  /** True when the deal has a real expiry within 24h. */
  urgent: boolean;
  expiresAt: string | null;
  /** ISO times already occupied on this platform (published/scheduled/suggested). */
  occupied: readonly string[];
}

export function decideSchedule(input: ScheduleInput): ScheduleDecision {
  const cfg = MARKETING.SCHEDULE;
  const nowMs = input.now.getTime();
  const gapMs = cfg.MIN_GAP_MINUTES * MIN_MS;
  const occupied = input.occupied.map((iso) => Date.parse(iso)).filter(Number.isFinite);
  const deadline = input.expiresAt ? Date.parse(input.expiresAt) - cfg.EXPIRY_BUFFER_MINUTES * MIN_MS : Number.POSITIVE_INFINITY;

  const dayCount = (ms: number) => occupied.filter((slot) => mytDayKey(slot) === mytDayKey(ms)).length;
  const free = (ms: number) => isInPostingWindow(ms) && occupied.every((slot) => Math.abs(slot - ms) >= gapMs) && dayCount(ms) < cfg.MAX_PER_PLATFORM_PER_DAY;

  if (deadline <= nowMs) return { action: "SKIP", reason: "Too close to (or past) the deal's expiry to promote." };

  if ((input.score >= MARKETING.POST_NOW_SCORE || input.urgent) && free(nowMs)) {
    return { action: "POST_NOW", at: input.now.toISOString(), reason: input.urgent ? "Deal ends within 24h and a posting slot is free." : "Top-scoring deal and a posting slot is free." };
  }

  const step = cfg.SLOT_STEP_MINUTES * MIN_MS;
  const horizon = nowMs + cfg.SEARCH_HORIZON_HOURS * 3_600_000;

  // Next quarter-hour boundary, then walk forward.
  for (let candidate = Math.ceil((nowMs + step) / step) * step; candidate <= horizon && candidate <= deadline; candidate += step) {
    if (free(candidate)) {
      return { action: "SCHEDULE", at: new Date(candidate).toISOString(), reason: "Next free slot inside the posting window, spaced from other posts." };
    }
  }

  return { action: "SKIP", reason: "No free posting slot before the deal expires or within 48 hours." };
}

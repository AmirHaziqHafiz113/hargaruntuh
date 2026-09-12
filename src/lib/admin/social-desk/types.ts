/**
 * View models for Admin → Growth → Social's Daily Social Deal Desk. Pure
 * types only — no database, no network.
 */

import type { SocialDeskEventType } from "@/social/desk-event-label";

export type SocialDeskPlatform = "threads" | "x" | "tiktok";
export const SOCIAL_DESK_PLATFORMS: readonly SocialDeskPlatform[] = ["threads", "x", "tiktok"];

export type SocialDeskManualStatus = "ready" | "posted" | "skipped";

export interface SocialDeskPlatformState {
  socialPostId: string;
  platform: SocialDeskPlatform;
  manualStatus: SocialDeskManualStatus;
  postedBy: string | null;
  aiCaption: string | null;
  aiCaptionFingerprint: string | null;
  aiCaptionSource: "deepseek" | "fallback" | null;
  fallbackCaption: string;
  preparingBy: string | null;
  preparingUntil: string | null;
}

export interface SocialDeskCandidate {
  campaignId: string;
  productId: string;
  productName: string;
  productSlug: string;
  imageUrl: string | null;
  destinationUrl: string;
  marketplaceName: string;
  currentPrice: number;
  previousPrice: number | null;
  savingsAmount: number | null;
  discountPercent: number | null;
  dealScore: number;
  createdAt: string;
  eventType: SocialDeskEventType;
  eventLabel: string;
  rankScore: number;
  isSourceShopee: boolean;
  /** True once every SOCIAL_DESK_PLATFORMS entry is 'posted' or 'skipped'. */
  isComplete: boolean;
  platforms: Record<SocialDeskPlatform, SocialDeskPlatformState>;
}

export type SocialDeskViewStatus = "ok" | "unavailable";

export interface SocialDeskTodayView {
  status: SocialDeskViewStatus;
  reason?: string;
  candidates: SocialDeskCandidate[];
  monitoredProductCount: number;
  mostRecentQualificationAt: string | null;
}

export interface SocialDeskHistoryDayEntry {
  /** YYYY-MM-DD, Asia/Kuala_Lumpur. */
  date: string;
  recommended: number;
  fullyCompleted: number;
  inProgress: number;
  skipped: number;
  candidates: SocialDeskCandidate[];
}

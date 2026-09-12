"use client";

/**
 * Daily Social Deal Desk — Today's Recommended Deals carousel + Posting
 * Kit (task: "BUILD: CHEAPSKIT DAILY SOCIAL DEAL DESK"). Client component:
 * selecting a card, claiming, generating/copying captions, and marking
 * posted are all local interactions on top of server-loaded data (no
 * client-side re-fetch of "today" — a page refresh re-runs the server
 * query, matching task section 38's "no unlimited client polling").
 *
 * Animation: CSS scroll-snap only (no new library) — respects
 * prefers-reduced-motion by disabling `scroll-behavior: smooth` via the
 * `motion-safe:` Tailwind variant.
 */

import { useEffect, useMemo, useState } from "react";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatPrice, formatTimeAgo } from "@/lib/format";
import {
  markSocialDeskAllPostedAction,
  markSocialDeskPlatformPostedAction,
  markSocialDeskPlatformSkippedAction,
  prepareSocialDeskPostingKitAction,
  releaseSocialDeskCandidateAction,
  type PrepareSocialDeskPostingKitResult,
} from "@/lib/admin/social-desk/posting-kit-actions";
import { SOCIAL_DESK_PLATFORMS, type SocialDeskCandidate, type SocialDeskPlatform } from "@/lib/admin/social-desk/types";

const EVENT_BADGE_TONE: BadgeTone = "warn";
const PLATFORM_LABEL: Record<SocialDeskPlatform, string> = { threads: "Threads", x: "X", tiktok: "TikTok" };

function DealCard({
  candidate,
  isTopPick,
  onSelect,
}: {
  candidate: SocialDeskCandidate;
  isTopPick: boolean;
  onSelect: () => void;
}) {
  const postedCount = SOCIAL_DESK_PLATFORMS.filter((p) => candidate.platforms[p]?.manualStatus !== "ready").length;

  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-64 shrink-0 snap-start flex-col overflow-hidden rounded-xl border border-line bg-surface text-left shadow-sm transition-transform hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none"
    >
      <div className="relative aspect-square w-full bg-canvas">
        {candidate.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- external marketplace-sourced image, dimensions vary per product
          <img src={candidate.imageUrl} alt={candidate.productName} className="h-full w-full object-contain" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-ink-400">No image</div>
        )}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          {isTopPick && <Badge tone="brand">TOP PICK</Badge>}
          <Badge tone={EVENT_BADGE_TONE}>{candidate.eventLabel}</Badge>
        </div>
      </div>

      <div className="space-y-1.5 p-3">
        <p className="line-clamp-2 text-sm font-semibold text-ink-900">{candidate.productName}</p>
        <div className="flex items-baseline gap-2">
          <span className="text-base font-bold tabular-nums text-ink-900">{formatPrice(candidate.currentPrice)}</span>
          {candidate.previousPrice !== null && (
            <span className="text-xs tabular-nums text-ink-400 line-through">{formatPrice(candidate.previousPrice)}</span>
          )}
        </div>
        {candidate.savingsAmount !== null && candidate.discountPercent !== null && (
          <p className="text-xs font-medium text-save-600">
            Save {formatPrice(candidate.savingsAmount)} ({Math.round(candidate.discountPercent)}% off)
          </p>
        )}
        <div className="flex items-center justify-between text-[11px] text-ink-500">
          <span>{candidate.marketplaceName}</span>
          <span>Score {Math.round(candidate.dealScore)}</span>
        </div>
        <p className="text-[11px] text-ink-400">{postedCount}/{SOCIAL_DESK_PLATFORMS.length} platforms done</p>
      </div>
    </button>
  );
}

function CopyButton({ getText, label = "Copy Text", disabled = false }: { getText: () => string; label?: string; disabled?: boolean }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(getText());
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // Clipboard API unavailable — nothing else reasonable to do; the text is still visible to select/copy manually.
        }
      }}
      className="rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-brand-600 hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
    >
      {copied ? "Copied ✓" : label}
    </button>
  );
}

function CopyImageButton({ imageUrl }: { imageUrl: string }) {
  const [state, setState] = useState<"idle" | "copied" | "unsupported">("idle");

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={async () => {
          try {
            const response = await fetch(imageUrl);
            const blob = await response.blob();

            await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
            setState("copied");
            setTimeout(() => setState("idle"), 1500);
          } catch {
            setState("unsupported");
          }
        }}
        className="rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-brand-600 hover:bg-canvas"
      >
        {state === "copied" ? "Copied ✓" : "Copy Image"}
      </button>
      {state === "unsupported" && (
        <a href={imageUrl} download className="text-xs font-semibold text-brand-600 underline">
          Download Image
        </a>
      )}
    </div>
  );
}

interface PostingKitProps {
  candidate: SocialDeskCandidate;
  onClose: () => void;
  onAdvance: () => void;
}

function PostingKit({ candidate, onClose, onAdvance }: PostingKitProps) {
  const [loading, setLoading] = useState(true);
  const [prepared, setPrepared] = useState<PrepareSocialDeskPostingKitResult | null>(null);
  const [platformStates, setPlatformStates] = useState(candidate.platforms);
  const [claimNotice, setClaimNotice] = useState<string | null>(null);
  const [releasedOnInvalid, setReleasedOnInvalid] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      // "FINAL SOCIAL DESK PRE-LAUNCH HARDENING": the ONE call on kit-open
      // — claims the lease, reloads CURRENT persisted deal/listing/product
      // facts (never the carousel DTO above), and only generates/fetches
      // copy when the deal is still genuinely valid and not
      // freshness-blocked.
      const result = await prepareSocialDeskPostingKitAction(candidate.campaignId);

      if (cancelled) return;

      setPrepared(result);
      setLoading(false);

      if (result.claim?.status === "already_claimed" && result.claim.preparingBy) {
        setClaimNotice(`Preparing by ${result.claim.preparingBy}`);
      }

      if (result.status === "invalid") {
        setReleasedOnInvalid(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [candidate.campaignId]);

  const isComplete = SOCIAL_DESK_PLATFORMS.every((p) => platformStates[p]?.manualStatus !== "ready");
  const isInvalid = prepared?.status === "invalid";
  const postingBlocked = Boolean(prepared?.postingBlocked);
  const controlsDisabled = isInvalid || postingBlocked;

  async function handleClose() {
    if (!releasedOnInvalid) {
      await releaseSocialDeskCandidateAction(candidate.campaignId);
    }

    onClose();
  }

  async function markPosted(platform: SocialDeskPlatform) {
    const state = platformStates[platform];

    if (!state) return;

    await markSocialDeskPlatformPostedAction(state.socialPostId);
    setPlatformStates((prev) => ({ ...prev, [platform]: { ...prev[platform], manualStatus: "posted" } }));
  }

  async function markSkipped(platform: SocialDeskPlatform) {
    const state = platformStates[platform];

    if (!state) return;

    await markSocialDeskPlatformSkippedAction(state.socialPostId);
    setPlatformStates((prev) => ({ ...prev, [platform]: { ...prev[platform], manualStatus: "skipped" } }));
  }

  async function markAllPosted() {
    await markSocialDeskAllPostedAction(candidate.campaignId);
    setPlatformStates((prev) => {
      const next = { ...prev };

      for (const platform of SOCIAL_DESK_PLATFORMS) {
        if (next[platform]?.manualStatus === "ready") {
          next[platform] = { ...next[platform], manualStatus: "posted" };
        }
      }

      return next;
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-surface p-5 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink-900">Social Posting Kit</h2>
            <p className="text-xs text-ink-500">{candidate.productName}</p>
          </div>
          <button type="button" onClick={handleClose} className="text-xs font-semibold text-ink-500 hover:text-ink-900">
            Close
          </button>
        </div>

        {claimNotice && <div className="mb-3 rounded-lg bg-warn-50 px-3 py-2 text-xs text-warn-700">{claimNotice}</div>}

        {loading ? (
          <p className="text-xs text-ink-500">Checking this deal&apos;s current status…</p>
        ) : isInvalid ? (
          <div className="rounded-lg bg-danger-50 px-3 py-3 text-sm font-semibold text-danger-700">Deal no longer recommended</div>
        ) : (
          <>
            {/* DEAL STATUS block (task section 9) — always the freshly REVALIDATED facts, never the carousel snapshot. */}
            <div className="mb-4 space-y-2 rounded-lg border border-line bg-canvas p-3 text-xs">
              <p className="font-semibold uppercase tracking-wide text-ink-500">Deal Status</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <p className="text-ink-500">Price</p>
                  <p className="font-semibold text-ink-900">{formatPrice(prepared?.deal?.currentPrice ?? candidate.currentPrice)}</p>
                </div>
                <div>
                  <p className="text-ink-500">Previous</p>
                  <p className="font-semibold text-ink-900">
                    {prepared?.deal?.previousPrice != null ? formatPrice(prepared.deal.previousPrice) : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-ink-500">Last observed</p>
                  <p className="font-semibold text-ink-900">{prepared?.deal?.lastSeenAt ? formatTimeAgo(prepared.deal.lastSeenAt) : "—"}</p>
                </div>
                <div>
                  <p className="text-ink-500">Freshness</p>
                  <p className={`font-semibold ${postingBlocked ? "text-danger-600" : "text-ink-900"}`}>
                    {prepared?.deal?.freshnessStatus === "MANUAL_REFRESH_REQUIRED" || prepared?.deal?.freshnessStatus === "VERY_STALE"
                      ? "Refresh Required"
                      : prepared?.deal?.freshnessStatus === "STALE"
                        ? "Needs Refreshing"
                        : "Fresh"}
                  </p>
                </div>
                <div className="col-span-2">
                  <p className="text-ink-500">Source</p>
                  <p className="font-semibold text-ink-900">{prepared?.deal?.marketplaceName ?? candidate.marketplaceName}</p>
                </div>
              </div>

              {postingBlocked && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-warn-50 px-2.5 py-2">
                  <p className="font-semibold text-warn-700">{prepared?.postingBlockedReason}</p>
                  {prepared?.deal?.isSourceShopee && (
                    <a href="/admin/sources/shopee" className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700">
                      Refresh Shopee Price
                    </a>
                  )}
                </div>
              )}

              {!postingBlocked && prepared?.deal?.freshnessStatus === "STALE" && (
                <p className="font-semibold text-warn-600">Price may need refreshing soon.</p>
              )}
            </div>

            <div className="mb-4 flex flex-wrap items-center gap-2">
              <CopyButton getText={() => prepared?.deal?.destinationUrl ?? candidate.destinationUrl} label="Copy Deal Link" disabled={controlsDisabled} />
              {candidate.imageUrl && <CopyImageButton imageUrl={candidate.imageUrl} />}
            </div>

            <div className="space-y-4">
              {SOCIAL_DESK_PLATFORMS.map((platform) => {
                const state = platformStates[platform];
                const captionText = prepared?.captions?.[platform]?.text ?? state?.fallbackCaption ?? "";

                return (
                  <div key={platform} className="rounded-lg border border-line p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-xs font-semibold uppercase tracking-wide text-ink-700">{PLATFORM_LABEL[platform]}</p>
                      <Badge tone={state?.manualStatus === "posted" ? "save" : state?.manualStatus === "skipped" ? "neutral" : "warn"}>
                        {state?.manualStatus === "posted" ? "POSTED" : state?.manualStatus === "skipped" ? "SKIPPED" : "READY"}
                      </Badge>
                    </div>

                    <p className="mb-2 whitespace-pre-wrap rounded-md bg-canvas p-2 text-xs text-ink-700">
                      {controlsDisabled ? "—" : captionText}
                    </p>

                    <div className="flex flex-wrap gap-2">
                      <CopyButton getText={() => captionText} disabled={controlsDisabled} />
                      <button
                        type="button"
                        onClick={() => void markPosted(platform)}
                        disabled={controlsDisabled || state?.manualStatus !== "ready"}
                        className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Mark {PLATFORM_LABEL[platform]} Posted
                      </button>
                      <button
                        type="button"
                        onClick={() => void markSkipped(platform)}
                        disabled={controlsDisabled || state?.manualStatus !== "ready"}
                        className="rounded-md border border-line px-2.5 py-1 text-xs font-semibold text-ink-600 hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Skip
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void markAllPosted()}
                disabled={controlsDisabled}
                className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
              >
                Mark All Posted
              </button>
              <button
                type="button"
                onClick={async () => {
                  await releaseSocialDeskCandidateAction(candidate.campaignId);
                  onAdvance();
                }}
                disabled={!isComplete}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next Unposted Deal
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface SocialDeskCarouselProps {
  candidates: SocialDeskCandidate[];
}

export function SocialDeskCarousel({ candidates }: SocialDeskCarouselProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const readyCandidates = useMemo(() => candidates.filter((c) => !c.isComplete), [candidates]);
  const selected = candidates.find((c) => c.campaignId === selectedId) ?? null;

  function selectNextUnposted(afterCampaignId?: string) {
    const pool = readyCandidates.filter((c) => c.campaignId !== afterCampaignId);

    setSelectedId(pool[0]?.campaignId ?? null);
  }

  return (
    <div className="space-y-3">
      <div
        className="motion-safe:scroll-smooth flex snap-x gap-4 overflow-x-auto pb-2"
        role="list"
        aria-label="Today's recommended deals"
      >
        {candidates.map((candidate, index) => (
          <div role="listitem" key={candidate.campaignId}>
            <DealCard candidate={candidate} isTopPick={index === 0 && !candidate.isComplete} onSelect={() => setSelectedId(candidate.campaignId)} />
          </div>
        ))}
      </div>

      {selected && (
        <PostingKit
          candidate={selected}
          onClose={() => setSelectedId(null)}
          onAdvance={() => selectNextUnposted(selected.campaignId)}
        />
      )}
    </div>
  );
}

"use client";

/**
 * Daily Social Deal Desk — top-level panel for Admin → Growth → Social
 * (task section 9/28). Renders the KPI summary + Ready/In Progress/
 * Completed filters + Today's carousel, or a graceful degraded/empty
 * state. This is the ONE component /admin/social/page.tsx mounts for the
 * new primary workflow — the existing review-queue UI on that page is
 * untouched, just relocated under its own "Advanced" section.
 */

import { useMemo, useState } from "react";

import { SOCIAL_DESK_PLATFORMS, type SocialDeskTodayView } from "@/lib/admin/social-desk/types";

import { SocialDeskCarousel } from "./SocialDeskCarousel";
import { SocialDeskEmptyState } from "./SocialDeskEmptyState";

type FilterValue = "ready" | "in_progress" | "completed";

function candidateProgress(candidate: SocialDeskTodayView["candidates"][number]): FilterValue {
  const statuses = SOCIAL_DESK_PLATFORMS.map((p) => candidate.platforms[p]?.manualStatus ?? "ready");

  if (statuses.every((status) => status !== "ready")) return "completed";
  if (statuses.some((status) => status !== "ready")) return "in_progress";

  return "ready";
}

interface SocialDeskPanelProps {
  view: SocialDeskTodayView;
}

export function SocialDeskPanel({ view }: SocialDeskPanelProps) {
  const [filter, setFilter] = useState<FilterValue>("ready");

  const grouped = useMemo(() => {
    const counts = { ready: 0, in_progress: 0, completed: 0 };

    for (const candidate of view.candidates) {
      counts[candidateProgress(candidate)] += 1;
    }

    return counts;
  }, [view.candidates]);

  const visible = useMemo(() => view.candidates.filter((candidate) => candidateProgress(candidate) === filter), [view.candidates, filter]);

  if (view.status === "unavailable") {
    const message =
      view.reason === "FEATURE_SCHEMA_MISSING"
        ? "Social Desk database setup required — migration 0030 has not been applied yet."
        : "Social Desk is temporarily unavailable.";

    return (
      <div className="rounded-xl border border-line bg-surface p-5">
        <h2 className="text-sm font-semibold text-ink-900">Today&apos;s Recommended Deals</h2>
        <p className="mt-2 text-xs text-warn-600">{message}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Today&apos;s Recommended Deals</h2>
        <p className="mt-1 text-xs text-ink-500">
          Genuinely new social-worthy events today (Malaysia time) — never yesterday&apos;s carry-over. Select a card to open its Posting Kit.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(["ready", "in_progress", "completed"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              filter === value ? "bg-brand-600 text-white" : "border border-line text-ink-600 hover:bg-canvas"
            }`}
          >
            {value === "ready" ? "Ready" : value === "in_progress" ? "In Progress" : "Completed"} ({grouped[value]})
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        filter === "ready" && view.candidates.length === 0 ? (
          <SocialDeskEmptyState monitoredProductCount={view.monitoredProductCount} mostRecentQualificationAt={view.mostRecentQualificationAt} />
        ) : (
          <p className="text-xs text-ink-500">No deals in this view.</p>
        )
      ) : (
        <SocialDeskCarousel candidates={visible} />
      )}
    </div>
  );
}

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Admin's one semantic status vocabulary (task: "Create a consistent
 * semantic badge system... Do not assign status colors independently on
 * every page"). save=green (active/healthy/connected/published/approved),
 * warn=amber (attention/pending/scheduled/candidate),
 * danger=red (failed/rejected/stale/disconnected), info=blue
 * (running/publishing), neutral=gray (inactive/draft/cancelled/not
 * configured). See src/lib/admin/status-badge.ts for the single mapping
 * table every admin page reads its tone from, rather than choosing one
 * inline per page.
 */
export type BadgeTone = "brand" | "neutral" | "save" | "warn" | "danger" | "info" | "custom";

const tones: Record<BadgeTone, string> = {
  brand: "bg-brand-500 text-white ring-brand-500",
  neutral: "bg-canvas text-ink-700 ring-line",
  save: "bg-save-50 text-save-700 ring-save-600/20",
  warn: "bg-warn-50 text-warn-700 ring-warn-600/20",
  danger: "bg-danger-50 text-danger-700 ring-danger-600/20",
  info: "bg-info-50 text-info-700 ring-info-600/20",
  custom: "",
};

interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}

export function Badge({ children, tone = "neutral", className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type BadgeTone = "brand" | "neutral" | "save" | "warn" | "custom";

const tones: Record<BadgeTone, string> = {
  brand: "bg-brand-500 text-white ring-brand-500",
  neutral: "bg-canvas text-ink-700 ring-line",
  save: "bg-save-50 text-save-700 ring-save-600/20",
  warn: "bg-amber-50 text-amber-800 ring-amber-200",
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

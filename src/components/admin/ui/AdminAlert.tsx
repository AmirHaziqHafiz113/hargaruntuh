import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type AdminAlertTone = "success" | "error" | "warning" | "info";

const TONE_CLASS: Record<AdminAlertTone, string> = {
  success: "bg-save-50 text-save-700 border-save-600/20",
  error: "bg-danger-50 text-danger-700 border-danger-600/20",
  warning: "bg-warn-50 text-warn-700 border-warn-600/20",
  info: "bg-info-50 text-info-700 border-info-600/20",
};

interface AdminAlertProps {
  tone: AdminAlertTone;
  children: ReactNode;
  className?: string;
}

/**
 * A single-line-or-short banner for outcome/status messages (e.g. the X
 * OAuth connect-flow result on /admin/social) — task's own "status is not
 * communicated by color alone" is satisfied by every tone's own distinct
 * wording, never a bare colored box with no text.
 */
export function AdminAlert({ tone, children, className }: AdminAlertProps) {
  return (
    <p role="status" className={cn("rounded-lg border px-3 py-2.5 text-sm", TONE_CLASS[tone], className)}>
      {children}
    </p>
  );
}

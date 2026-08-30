import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface AdminCardProps {
  children: ReactNode;
  className?: string;
  title?: string;
  actions?: ReactNode;
}

/**
 * The one bordered-white-panel shape every admin card/section uses —
 * consolidates the `rounded-xl border border-line bg-surface p-4`
 * pattern that was previously repeated inline across
 * SchedulerHealthCard/SocialProviderReadinessCard/XConnectionPanel/etc.
 * Optional `title` renders the same small-heading-plus-actions-row shape
 * those cards already used, so callers with a header don't need to
 * hand-roll it themselves.
 */
export function AdminCard({ children, className, title, actions }: AdminCardProps) {
  return (
    <div className={cn("rounded-xl border border-line bg-surface p-4", className)}>
      {title ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink-900">{title}</h2>
          {actions}
        </div>
      ) : null}
      {children}
    </div>
  );
}

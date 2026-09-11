import type { ReactNode } from "react";

import { AdminCard } from "@/components/admin/ui/AdminCard";

interface AdminChartCardProps {
  title: string;
  /** A short, one-line business question or context note shown under the title — e.g. "Do larger discounts attract more clicks?" */
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * The shared wrapper every analytics chart renders inside — a plain Server
 * Component (no client JS of its own) built on the existing AdminCard, so a
 * client chart component underneath never needs to duplicate the
 * title/description/border chrome itself.
 */
export function AdminChartCard({ title, description, actions, children }: AdminChartCardProps) {
  return (
    <AdminCard title={title} actions={actions}>
      {description ? <p className="mb-3 -mt-1 text-xs text-ink-500">{description}</p> : null}
      {children}
    </AdminCard>
  );
}

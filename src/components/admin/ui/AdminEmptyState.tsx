import { DealsStateMessage } from "@/components/deals/DealsStateMessage";

interface AdminEmptyStateProps {
  tone: "empty" | "empty-filtered" | "error";
  message: string;
  clearFiltersHref?: string;
}

/**
 * The admin-facing wrapper around the shared DealsStateMessage — that
 * component is reused across public pages too (each passing its own
 * localized copy) and defaults to Malay copy for its historical admin
 * callers. This wrapper exists so every /admin/* page gets English copy
 * (task's own "admin must be English-only" requirement) without touching
 * DealsStateMessage's public-facing default behavior at all — every
 * public call site is completely untouched by this file.
 */
export function AdminEmptyState({ tone, message, clearFiltersHref }: AdminEmptyStateProps) {
  return (
    <DealsStateMessage tone={tone} message={message} clearFiltersLabel="Clear Filters" clearFiltersHref={clearFiltersHref} />
  );
}

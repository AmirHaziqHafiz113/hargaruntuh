import { AdminCard } from "@/components/admin/ui/AdminCard";
import { formatFreshnessAge } from "@/lib/admin/monitoring/freshness-rules";
import type { ProductFreshnessSummary } from "@/lib/admin/monitoring/freshness-rules";

interface AdminProductFreshnessSummaryListProps {
  summaries: ProductFreshnessSummary[];
  productNames: Record<string, string>;
}

/**
 * Task section 5 — canonical product summary. Scoped to the listings
 * already fetched for the CURRENT freshness-table page (a documented
 * simplification: a product whose listings span two pages of the table
 * only shows the listings visible on this page here — the listing table
 * itself always shows every individual listing, so nothing is hidden,
 * only this summary's cross-page completeness is bounded).
 */
export function AdminProductFreshnessSummaryList({ summaries, productNames }: AdminProductFreshnessSummaryListProps) {
  const multiListingProducts = summaries.filter((summary) => summary.listingCount > 1);

  if (multiListingProducts.length === 0) {
    return null;
  }

  return (
    <AdminCard title="Canonical Product Summary">
      <p className="text-xs text-ink-500">Products with more than one listing on this page — individual listing freshness is never hidden by this summary.</p>
      <ul className="space-y-2">
        {multiListingProducts.map((summary) => (
          <li key={summary.productId} className="rounded-lg border border-line p-3 text-sm">
            <p className="font-semibold text-ink-900">{productNames[summary.productId] ?? "Unknown product"}</p>
            <p className="mt-1 text-xs text-ink-500">
              {summary.listingCount} listings — {summary.countsByStatus.FRESH} fresh, {summary.countsByStatus.STALE} stale,{" "}
              {summary.countsByStatus.VERY_STALE} very stale
              {summary.countsByStatus.MANUAL_REFRESH_REQUIRED > 0 ? `, ${summary.countsByStatus.MANUAL_REFRESH_REQUIRED} manual-refresh-required` : ""}
              {summary.countsByStatus.NEVER_CHECKED > 0 ? `, ${summary.countsByStatus.NEVER_CHECKED} never checked` : ""}
            </p>
            <p className="mt-1 text-xs text-ink-500">
              Oldest: {summary.oldest ? `${summary.oldest.marketplaceName} — ${formatFreshnessAge(summary.oldest.ageMs)}` : "—"} · Newest:{" "}
              {summary.newest ? `${summary.newest.marketplaceName} — ${formatFreshnessAge(summary.newest.ageMs)}` : "—"}
            </p>
          </li>
        ))}
      </ul>
    </AdminCard>
  );
}

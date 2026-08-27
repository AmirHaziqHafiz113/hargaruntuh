import Link from "next/link";

import { formatDateTime, formatPrice } from "@/lib/format";
import type { RecentDealActivityResult } from "@/lib/admin/types";

const STATUS_TONE: Record<string, string> = {
  active: "text-save-600",
  candidate: "text-amber-700",
  expired: "text-ink-500",
  rejected: "text-red-600",
  hidden: "text-ink-400",
};

interface RecentDealActivityTableProps {
  result: RecentDealActivityResult;
}

/**
 * Newest ~10 `deals` rows across EVERY status (active, candidate, expired,
 * rejected, hidden) — an operational activity feed, not the public
 * "currently active deals" list. Read-only — no approve/reject/hide
 * controls yet.
 */
export function RecentDealActivityTable({ result }: RecentDealActivityTableProps) {
  if (result.status === "error") {
    return <p className="text-sm text-ink-500">Aktiviti deal tidak tersedia buat masa ini.</p>;
  }

  if (result.deals.length === 0) {
    return <p className="text-sm text-ink-500">Belum ada aktiviti deal direkodkan.</p>;
  }

  return (
    <ul className="divide-y divide-line">
      {result.deals.map((deal) => (
        <li
          key={deal.dealId}
          className="flex flex-wrap items-center justify-between gap-3 py-3"
        >
          <div className="min-w-0">
            {deal.productSlug ? (
              <Link
                href={`/products/${deal.productSlug}`}
                className="block truncate text-sm font-semibold text-ink-900 hover:text-brand-600"
              >
                {deal.listingTitle}
              </Link>
            ) : (
              <p className="truncate text-sm font-semibold text-ink-900">{deal.listingTitle}</p>
            )}
            <p className="mt-0.5 text-xs text-ink-500">
              {deal.marketplaceName} ·{" "}
              <span className={STATUS_TONE[deal.status] ?? "text-ink-500"}>{deal.status}</span> ·{" "}
              {formatDateTime(deal.detectedAt)}
            </p>
          </div>

          <div className="text-right text-sm">
            <p className="font-semibold text-ink-900 tabular-nums">
              {formatPrice(deal.currentPrice)}
            </p>
            <p className="text-xs text-ink-400 tabular-nums">
              {deal.discountPercent !== null ? (
                <span className="text-save-600">-{deal.discountPercent.toFixed(2)}% · </span>
              ) : null}
              Skor {deal.score.toFixed(2)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

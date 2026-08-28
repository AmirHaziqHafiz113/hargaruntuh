import Link from "next/link";

import { DealActionButton } from "@/components/admin/deals/DealActionButton";
import { GenerateSocialPostButton } from "@/components/admin/social/GenerateSocialPostButton";
import {
  activateDeal,
  expireDeal,
  hideDeal,
  rejectDeal,
  returnDealToAutomation,
} from "@/lib/admin/deals/actions";
import type { AdminDealAction, AdminDealRow } from "@/lib/admin/deals/types";
import { getAvailableDealActions } from "@/lib/admin/deals/validation";
import { formatDateTime, formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_LABELS: Record<AdminDealRow["status"], string> = {
  active: "Aktif",
  candidate: "Calon",
  expired: "Tamat Tempoh",
  rejected: "Ditolak",
  hidden: "Disembunyikan",
};

const STATUS_TONE: Record<AdminDealRow["status"], string> = {
  active: "text-save-600",
  candidate: "text-amber-700",
  expired: "text-ink-500",
  rejected: "text-red-600",
  hidden: "text-ink-400",
};

const MANAGEMENT_LABELS: Record<AdminDealRow["managementSource"], string> = {
  automated: "Automatik",
  manual: "Manual",
};

const ACTION_CONFIG: Record<
  AdminDealAction,
  {
    label: string;
    action: typeof hideDeal;
    confirmMessage?: string;
    tone?: "default" | "danger";
  }
> = {
  activate: { label: "Aktifkan", action: activateDeal },
  hide: {
    label: "Sembunyi",
    action: hideDeal,
    confirmMessage: "Sembunyikan deal ini daripada paparan awam?",
  },
  reject: {
    label: "Tolak",
    action: rejectDeal,
    confirmMessage: "Tolak deal ini?",
    tone: "danger",
  },
  expire: {
    label: "Tamatkan",
    action: expireDeal,
    confirmMessage: "Tamatkan deal ini sekarang?",
  },
  "return-to-automation": {
    label: "Pulang ke Automasi",
    action: returnDealToAutomation,
  },
};

interface AdminDealsTableProps {
  deals: AdminDealRow[];
}

/**
 * The management table itself. Which action buttons render per row comes
 * from the exact same getAvailableDealActions() the server actions
 * (src/lib/admin/deals/actions.ts) re-check against fresh state before
 * mutating — this is presentation only, never the actual authorization.
 */
export function AdminDealsTable({ deals }: AdminDealsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Produk / Listing</th>
            <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Harga</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Rujukan</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Jimat</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Diskaun</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Skor</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Sumber</th>
            <th scope="col" className="py-2 pr-4 font-medium">Masa</th>
            <th scope="col" className="py-2 pr-4 font-medium">Sosial</th>
            <th scope="col" className="py-2 font-medium">Tindakan</th>
          </tr>
        </thead>
        <tbody>
          {deals.map((deal) => {
            const priceMismatch = deal.dealCurrentPrice !== deal.listingCurrentPrice;
            const actions = getAvailableDealActions(deal.status, deal.managementSource);

            return (
              <tr key={deal.dealId} className="border-b border-line/60 align-top last:border-0">
                <td className="py-2.5 pr-4">
                  {deal.productSlug ? (
                    <Link
                      href={`/products/${deal.productSlug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block max-w-52 truncate font-semibold text-ink-900 hover:text-brand-600"
                    >
                      {deal.listingTitle}
                    </Link>
                  ) : (
                    <p className="max-w-52 truncate font-semibold text-ink-900">
                      {deal.listingTitle}
                    </p>
                  )}
                  {deal.merchantName ? (
                    <p className="truncate text-xs text-ink-500">{deal.merchantName}</p>
                  ) : null}
                </td>

                <td className="py-2.5 pr-4 text-ink-700">{deal.marketplaceName}</td>

                <td className="py-2.5 pr-4 text-right tabular-nums">
                  <p className="font-semibold text-ink-900">{formatPrice(deal.dealCurrentPrice)}</p>
                  {priceMismatch ? (
                    <p className="text-[11px] text-amber-700" title="Harga listing semasa berbeza daripada rekod deal">
                      Listing: {formatPrice(deal.listingCurrentPrice)}
                    </p>
                  ) : null}
                </td>

                <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                  {deal.referencePrice !== null ? formatPrice(deal.referencePrice) : "—"}
                </td>

                <td className="py-2.5 pr-4 text-right tabular-nums text-save-600">
                  {deal.savingsAmount !== null ? formatPrice(deal.savingsAmount) : "—"}
                </td>

                <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                  {deal.discountPercent !== null ? `${deal.discountPercent.toFixed(2)}%` : "—"}
                </td>

                <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                  {deal.score.toFixed(2)}
                </td>

                <td className={cn("py-2.5 pr-4 font-medium", STATUS_TONE[deal.status])}>
                  {STATUS_LABELS[deal.status]}
                </td>

                <td className="py-2.5 pr-4 text-ink-700">
                  {MANAGEMENT_LABELS[deal.managementSource]}
                </td>

                <td className="py-2.5 pr-4 text-xs text-ink-500">
                  <p>Kesan: {formatDateTime(deal.detectedAt)}</p>
                  <p>Mula: {formatDateTime(deal.startsAt)}</p>
                  <p>Tamat: {deal.expiresAt ? formatDateTime(deal.expiresAt) : "—"}</p>
                </td>

                <td className="py-2.5 pr-4">
                  {deal.socialPost ? (
                    <Link
                      href={`/admin/social?dealId=${deal.dealId}`}
                      className="text-xs font-semibold text-brand-600 hover:text-brand-700"
                    >
                      Lihat Pos Sosial
                    </Link>
                  ) : deal.status === "active" ? (
                    <GenerateSocialPostButton dealId={deal.dealId} />
                  ) : (
                    <span className="text-xs text-ink-400">—</span>
                  )}
                </td>

                <td className="py-2.5">
                  <div className="flex flex-col gap-1.5">
                    {actions.map((action) => {
                      const config = ACTION_CONFIG[action];

                      return (
                        <DealActionButton
                          key={action}
                          dealId={deal.dealId}
                          action={config.action}
                          label={config.label}
                          confirmMessage={config.confirmMessage}
                          tone={config.tone}
                        />
                      );
                    })}
                    {actions.length === 0 ? (
                      <span className="text-xs text-ink-400">Tiada tindakan</span>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

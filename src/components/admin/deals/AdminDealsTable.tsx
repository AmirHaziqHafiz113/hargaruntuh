import Link from "next/link";

import { DealActionButton } from "@/components/admin/deals/DealActionButton";
import { VerifyDealButton } from "@/components/admin/deals/VerifyDealButton";
import { GenerateSocialPostButton } from "@/components/admin/social/GenerateSocialPostButton";
import { Badge } from "@/components/ui/Badge";
import {
  activateDeal,
  expireDeal,
  hideDeal,
  rejectDeal,
  returnDealToAutomation,
} from "@/lib/admin/deals/actions";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import type { AdminDealAction, AdminDealRow } from "@/lib/admin/deals/types";
import { canVerifyWebsiteDealCandidate, getAvailableDealActions } from "@/lib/admin/deals/validation";
import { formatDateTime, formatPrice } from "@/lib/format";

const STATUS_LABELS: Record<AdminDealRow["status"], string> = {
  active: "Active",
  candidate: "Candidate",
  expired: "Expired",
  rejected: "Rejected",
  hidden: "Hidden",
};

const MANAGEMENT_LABELS: Record<AdminDealRow["managementSource"], string> = {
  automated: "Automated",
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
  activate: { label: "Activate", action: activateDeal },
  hide: {
    label: "Hide",
    action: hideDeal,
    confirmMessage: "Hide this deal from public display?",
  },
  reject: {
    label: "Reject",
    action: rejectDeal,
    confirmMessage: "Reject this deal?",
    tone: "danger",
  },
  expire: {
    label: "Expire",
    action: expireDeal,
    confirmMessage: "Expire this deal now?",
  },
  "return-to-automation": {
    label: "Return to Automation",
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
            <th scope="col" className="py-2 pr-4 font-medium">Product / Listing</th>
            <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Price</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Reference</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Savings</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Discount</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Score</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Source</th>
            <th scope="col" className="py-2 pr-4 font-medium">Timing</th>
            <th scope="col" className="py-2 pr-4 font-medium">Social</th>
            <th scope="col" className="py-2 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {deals.map((deal) => {
            const priceMismatch = deal.dealCurrentPrice !== deal.listingCurrentPrice;
            const actions = getAvailableDealActions(deal.status, deal.managementSource);
            const showVerifyDeal = canVerifyWebsiteDealCandidate(deal.status, deal.isWebsiteSource);

            return (
              <tr key={deal.dealId} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                <td className="py-2.5 pr-4">
                  {deal.productSlug ? (
                    <Link
                      href={`/products/${deal.productSlug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block max-w-52 truncate font-semibold text-ink-900 hover:text-brand-600"
                      title={deal.listingTitle}
                    >
                      {deal.listingTitle}
                    </Link>
                  ) : (
                    <p className="max-w-52 truncate font-semibold text-ink-900" title={deal.listingTitle}>
                      {deal.listingTitle}
                    </p>
                  )}
                  {deal.merchantName ? (
                    <p className="truncate text-xs text-ink-500">{deal.merchantName}</p>
                  ) : null}
                </td>

                <td className="py-2.5 pr-4 text-ink-700">
                  {deal.marketplaceName}
                  {deal.isWebsiteSource ? (
                    <span className="ml-1.5 rounded border border-line px-1 py-0.5 text-[10px] font-semibold text-ink-500">
                      Website
                    </span>
                  ) : null}
                </td>

                <td className="py-2.5 pr-4 text-right tabular-nums">
                  <p className="font-semibold text-ink-900">{formatPrice(deal.dealCurrentPrice)}</p>
                  {priceMismatch ? (
                    <p className="text-[11px] text-warn-700" title="Current listing price differs from the deal record">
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

                <td className="py-2.5 pr-4">
                  <Badge tone={statusBadgeTone(deal.status)}>{STATUS_LABELS[deal.status]}</Badge>
                  {deal.ai ? (
                    <div className="mt-1 max-w-48 space-y-0.5 text-[11px] text-ink-500">
                      {deal.ai.judgeVerdict ? (
                        <p>
                          AI: {deal.ai.judgeVerdict}
                          {deal.ai.judgeScore !== null ? ` (${deal.ai.judgeScore})` : ""}
                        </p>
                      ) : null}
                      {deal.ai.judgeReason ? <p className="truncate" title={deal.ai.judgeReason}>{deal.ai.judgeReason}</p> : null}
                      {deal.ai.lastVerifiedAt ? <p>Verified: {formatDateTime(deal.ai.lastVerifiedAt)}</p> : null}
                    </div>
                  ) : null}
                </td>

                <td className="py-2.5 pr-4 text-ink-700">
                  {MANAGEMENT_LABELS[deal.managementSource]}
                </td>

                <td className="py-2.5 pr-4 text-xs text-ink-500">
                  <p>Detected: {formatDateTime(deal.detectedAt)}</p>
                  <p>Starts: {formatDateTime(deal.startsAt)}</p>
                  <p>Expires: {deal.expiresAt ? formatDateTime(deal.expiresAt) : "—"}</p>
                </td>

                <td className="py-2.5 pr-4">
                  {deal.socialPost ? (
                    <Link
                      href={`/admin/social?dealId=${deal.dealId}`}
                      className="text-xs font-semibold text-brand-600 hover:text-brand-700"
                    >
                      View Social Post
                    </Link>
                  ) : deal.status === "active" ? (
                    <GenerateSocialPostButton dealId={deal.dealId} />
                  ) : (
                    <span className="text-xs text-ink-400">—</span>
                  )}
                </td>

                <td className="py-2.5">
                  <div className="flex flex-col gap-1.5">
                    {showVerifyDeal ? <VerifyDealButton dealId={deal.dealId} /> : null}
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
                    {actions.length === 0 && !showVerifyDeal ? (
                      <span className="text-xs text-ink-400">No actions</span>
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

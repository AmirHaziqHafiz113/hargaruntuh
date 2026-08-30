import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { pauseAlert, resumeAlert, unsubscribeAlertByAdmin } from "@/lib/admin/alerts/actions";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import type { AdminAlertAction, AdminAlertRow } from "@/lib/admin/alerts/types";
import { formatDateTime, formatPrice } from "@/lib/format";
import { getAvailableAdminAlertActions } from "@/alerts/lifecycle";

import { AlertActionButton } from "./AlertActionButton";
import { RevealEmailButton } from "./RevealEmailButton";

const STATUS_LABELS: Record<AdminAlertRow["status"], string> = {
  pending_confirmation: "Pending Confirmation",
  active: "Active",
  triggered: "Triggered",
  paused: "Paused",
  unsubscribed: "Unsubscribed",
};

const STATUS_KEY: Record<AdminAlertRow["status"], string> = {
  pending_confirmation: "pending",
  active: "active",
  triggered: "running",
  paused: "inactive",
  unsubscribed: "cancelled",
};

const TRIGGER_MODE_LABELS: Record<AdminAlertRow["triggerMode"], string> = {
  target_price: "Target Price",
  any_price_drop: "Any Drop",
  new_all_time_low: "New All-Time Low",
};

const ACTION_CONFIG: Partial<
  Record<AdminAlertAction, { label: string; action: typeof pauseAlert; confirmMessage?: string; tone?: "default" | "danger" }>
> = {
  pause: { label: "Pause", action: pauseAlert },
  resume: { label: "Resume", action: resumeAlert },
  unsubscribe: {
    label: "Unsubscribe",
    action: unsubscribeAlertByAdmin,
    confirmMessage: "Unsubscribe this price alert?",
    tone: "danger",
  },
};

interface AdminAlertTableProps {
  alerts: AdminAlertRow[];
}

/**
 * The management table. Which action buttons render per row comes from the
 * exact same getAvailableAdminAlertActions() the server actions
 * (src/lib/admin/alerts/actions.ts) re-check against fresh state before
 * mutating — presentation only, never the actual authorization, same split
 * as every other admin table in this codebase. Email is always masked by
 * default (RevealEmailButton) — see this task's own email-privacy rule.
 */
export function AdminAlertTable({ alerts }: AdminAlertTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1150px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Product</th>
            <th scope="col" className="py-2 pr-4 font-medium">Email</th>
            <th scope="col" className="py-2 pr-4 font-medium">Type</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Target</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Created</th>
            <th scope="col" className="py-2 pr-4 font-medium">Confirmed</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Triggered</th>
            <th scope="col" className="py-2 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {alerts.map((alert) => {
            const actions = getAvailableAdminAlertActions(alert.status);

            return (
              <tr key={alert.id} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                <td className="py-2.5 pr-4">
                  {alert.productSlug ? (
                    <Link
                      href={`/products/${alert.productSlug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block max-w-48 truncate font-semibold text-ink-900 hover:text-brand-600"
                    >
                      {alert.productName}
                    </Link>
                  ) : (
                    <p className="max-w-48 truncate font-semibold text-ink-900">{alert.productName}</p>
                  )}
                  {alert.marketplaceName ? (
                    <p className="truncate text-xs text-ink-500">{alert.marketplaceName} only</p>
                  ) : (
                    <p className="truncate text-xs text-ink-500">All marketplaces (lowest price)</p>
                  )}
                </td>

                <td className="py-2.5 pr-4">
                  <RevealEmailButton id={alert.id} maskedEmail={alert.maskedEmail} />
                </td>

                <td className="py-2.5 pr-4 text-ink-700">{TRIGGER_MODE_LABELS[alert.triggerMode]}</td>

                <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                  {alert.targetPrice !== null ? formatPrice(alert.targetPrice) : "—"}
                </td>

                <td className="py-2.5 pr-4">
                  <Badge tone={statusBadgeTone(STATUS_KEY[alert.status])}>{STATUS_LABELS[alert.status]}</Badge>
                </td>

                <td className="py-2.5 pr-4 text-xs text-ink-500">{formatDateTime(alert.createdAt)}</td>

                <td className="py-2.5 pr-4 text-xs text-ink-500">
                  {alert.confirmedAt ? formatDateTime(alert.confirmedAt) : "—"}
                </td>

                <td className="py-2.5 pr-4 text-xs text-ink-500">
                  {alert.lastTriggeredAt ? formatDateTime(alert.lastTriggeredAt) : "—"}
                </td>

                <td className="py-2.5">
                  <div className="flex flex-col gap-1.5">
                    {actions.map((action) => {
                      const config = ACTION_CONFIG[action];

                      if (!config) {
                        return null;
                      }

                      return (
                        <AlertActionButton
                          key={action}
                          id={alert.id}
                          action={config.action}
                          label={config.label}
                          confirmMessage={config.confirmMessage}
                          tone={config.tone}
                        />
                      );
                    })}
                    {actions.length === 0 ? <span className="text-xs text-ink-400">No actions</span> : null}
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

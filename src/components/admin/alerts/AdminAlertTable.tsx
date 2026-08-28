import Link from "next/link";

import { pauseAlert, resumeAlert, unsubscribeAlertByAdmin } from "@/lib/admin/alerts/actions";
import type { AdminAlertAction, AdminAlertRow } from "@/lib/admin/alerts/types";
import { formatDateTime, formatPrice } from "@/lib/format";
import { getAvailableAdminAlertActions } from "@/alerts/lifecycle";
import { cn } from "@/lib/utils";

import { AlertActionButton } from "./AlertActionButton";
import { RevealEmailButton } from "./RevealEmailButton";

const STATUS_LABELS: Record<AdminAlertRow["status"], string> = {
  pending_confirmation: "Menunggu Pengesahan",
  active: "Aktif",
  triggered: "Telah Dicetuskan",
  paused: "Dijeda",
  unsubscribed: "Berhenti Langgan",
};

const STATUS_TONE: Record<AdminAlertRow["status"], string> = {
  pending_confirmation: "text-amber-700",
  active: "text-save-600",
  triggered: "text-brand-600",
  paused: "text-ink-500",
  unsubscribed: "text-ink-400",
};

const TRIGGER_MODE_LABELS: Record<AdminAlertRow["triggerMode"], string> = {
  target_price: "Harga Sasaran",
  any_price_drop: "Sebarang Penurunan",
  new_all_time_low: "Harga Terendah Baharu",
};

const ACTION_CONFIG: Partial<
  Record<AdminAlertAction, { label: string; action: typeof pauseAlert; confirmMessage?: string; tone?: "default" | "danger" }>
> = {
  pause: { label: "Jeda", action: pauseAlert },
  resume: { label: "Sambung", action: resumeAlert },
  unsubscribe: {
    label: "Berhenti Langgan",
    action: unsubscribeAlertByAdmin,
    confirmMessage: "Berhenti langgan makluman harga ini?",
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
            <th scope="col" className="py-2 pr-4 font-medium">Produk</th>
            <th scope="col" className="py-2 pr-4 font-medium">E-mel</th>
            <th scope="col" className="py-2 pr-4 font-medium">Jenis</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Sasaran</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Dicipta</th>
            <th scope="col" className="py-2 pr-4 font-medium">Disahkan</th>
            <th scope="col" className="py-2 pr-4 font-medium">Terakhir Dicetuskan</th>
            <th scope="col" className="py-2 font-medium">Tindakan</th>
          </tr>
        </thead>
        <tbody>
          {alerts.map((alert) => {
            const actions = getAvailableAdminAlertActions(alert.status);

            return (
              <tr key={alert.id} className="border-b border-line/60 align-top last:border-0">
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
                    <p className="truncate text-xs text-ink-500">{alert.marketplaceName} sahaja</p>
                  ) : (
                    <p className="truncate text-xs text-ink-500">Semua marketplace (harga terendah)</p>
                  )}
                </td>

                <td className="py-2.5 pr-4">
                  <RevealEmailButton id={alert.id} maskedEmail={alert.maskedEmail} />
                </td>

                <td className="py-2.5 pr-4 text-ink-700">{TRIGGER_MODE_LABELS[alert.triggerMode]}</td>

                <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                  {alert.targetPrice !== null ? formatPrice(alert.targetPrice) : "—"}
                </td>

                <td className={cn("py-2.5 pr-4 font-medium", STATUS_TONE[alert.status])}>
                  {STATUS_LABELS[alert.status]}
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
                    {actions.length === 0 ? <span className="text-xs text-ink-400">Tiada tindakan</span> : null}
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

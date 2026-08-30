import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { formatDateTime } from "@/lib/format";
import type { XAccessTokenStatus, XConnectionSummary } from "@/social/providers/x/oauth/connection-status";

import { DisconnectXButton } from "./DisconnectXButton";

const TOKEN_STATUS_LABEL: Record<XAccessTokenStatus, string> = {
  valid: "Sah",
  refresh_needed: "Perlu Disegar Semula",
  expired: "Tamat Tempoh",
  unknown: "Tidak Diketahui",
};

const TOKEN_STATUS_TONE: Record<XAccessTokenStatus, "save" | "warn" | "neutral"> = {
  valid: "save",
  refresh_needed: "warn",
  expired: "warn",
  unknown: "neutral",
};

interface XConnectionPanelProps {
  summary: XConnectionSummary;
  /** isXAppConfigured() && isSocialTokenEncryptionConfigured() — task section 13's "Only render Connect action when: X app config present AND token encryption configured". */
  readyToConnect: boolean;
}

/**
 * Task 9→(this task) section 13 — never renders a token/secret/fragment
 * of one. `summary` (src/social/providers/x/oauth/connection-status.ts)
 * only ever carries booleans/timestamps/the account display name — no
 * secret value reaches this component at all.
 */
export function XConnectionPanel({ summary, readyToConnect }: XConnectionPanelProps) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink-900">X — Sambungan OAuth</h2>
        <Badge tone={summary.connected ? "save" : "neutral"}>{summary.connected ? "Bersambung" : "Tidak Bersambung"}</Badge>
      </div>

      {summary.connected ? (
        <div className="space-y-2 text-xs text-ink-500">
          <p>
            Akaun:{" "}
            <span className="text-ink-900">{summary.accountUsername ?? "Tidak diketahui"}</span>
          </p>
          <p>
            Disambungkan:{" "}
            <span className="tabular-nums text-ink-900">
              {summary.connectedAt ? formatDateTime(summary.connectedAt) : "—"}
            </span>
          </p>
          <p className="flex items-center gap-2">
            <span>Status Token:</span>
            <Badge tone={TOKEN_STATUS_TONE[summary.tokenStatus]}>{TOKEN_STATUS_LABEL[summary.tokenStatus]}</Badge>
          </p>

          <div className="pt-1">
            <DisconnectXButton />
          </div>
        </div>
      ) : readyToConnect ? (
        <Link
          href="/api/admin/social/x/connect"
          className="inline-flex h-9 items-center justify-center rounded-lg border border-brand-300 px-3 text-sm font-semibold text-brand-600 hover:bg-brand-50"
        >
          Sambung X
        </Link>
      ) : (
        <p className="text-xs text-ink-500">
          Konfigurasi X_CLIENT_ID/X_CLIENT_SECRET dan kunci penyulitan token (SOCIAL_TOKEN_ENCRYPTION_KEY) diperlukan
          sebelum sambungan X boleh dibuat.
        </p>
      )}
    </div>
  );
}

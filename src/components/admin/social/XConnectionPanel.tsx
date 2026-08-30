import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { formatDateTime } from "@/lib/format";
import type { XAccessTokenStatus, XConnectionSummary } from "@/social/providers/x/oauth/connection-status";

import { DisconnectXButton } from "./DisconnectXButton";

const TOKEN_STATUS_LABEL: Record<XAccessTokenStatus, string> = {
  valid: "Valid",
  refresh_needed: "Refresh Needed",
  expired: "Expired",
  unknown: "Unknown",
};

const TOKEN_STATUS_TONE: Record<XAccessTokenStatus, "save" | "warn" | "neutral"> = {
  valid: "save",
  refresh_needed: "warn",
  expired: "warn",
  unknown: "neutral",
};

interface XConnectionPanelProps {
  summary: XConnectionSummary;
  /** isXAppConfigured() && isSocialTokenEncryptionConfigured() — task's own "Only render Connect action when: X app config present AND token encryption configured". */
  readyToConnect: boolean;
}

/**
 * The X sub-section of /admin/social's unified "Publishing Readiness" card
 * (src/components/admin/social/SocialProviderReadinessCard.tsx — the only
 * caller). Deliberately has no card/border of its own — it is embedded
 * content, not a standalone panel.
 *
 * Never renders a token/secret/fragment of one. `summary`
 * (src/social/providers/x/oauth/connection-status.ts) only ever carries
 * booleans/timestamps/the account display name — no secret value reaches
 * this component at all.
 */
export function XConnectionPanel({ summary, readyToConnect }: XConnectionPanelProps) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-semibold text-ink-900">X</span>
        <Badge tone={summary.connected ? "save" : "neutral"}>{summary.connected ? "Connected" : "Not Connected"}</Badge>
      </div>

      {summary.connected ? (
        <div className="space-y-2 text-xs text-ink-500">
          <p>
            Account:{" "}
            <span className="text-ink-900">{summary.accountUsername ?? "Unknown"}</span>
          </p>
          <p>
            Connected:{" "}
            <span className="tabular-nums text-ink-900">
              {summary.connectedAt ? formatDateTime(summary.connectedAt) : "—"}
            </span>
          </p>
          <p className="flex items-center gap-2">
            <span>Token Status:</span>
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
          Connect X
        </Link>
      ) : (
        <p className="text-xs text-ink-500">
          X_CLIENT_ID/X_CLIENT_SECRET and a token encryption key (SOCIAL_TOKEN_ENCRYPTION_KEY) are required before X
          can be connected.
        </p>
      )}
    </div>
  );
}

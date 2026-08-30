import { AdminCard } from "@/components/admin/ui/AdminCard";
import { Badge } from "@/components/ui/Badge";
import type { SocialProviderReadiness } from "@/social/publishing/readiness";
import type { XConnectionSummary } from "@/social/providers/x/oauth/connection-status";

import { XConnectionPanel } from "./XConnectionPanel";

interface SocialProviderReadinessCardProps {
  readiness: SocialProviderReadiness[];
  xConnection: XConnectionSummary;
  xReadyToConnect: boolean;
}

/**
 * The one "Publishing Readiness" card /admin/social shows (task's own
 * suggested layout — X connection detail, Threads configured/not, and the
 * global publishing switch, together in one place). Never renders a
 * token/secret/fragment of one — every value here is a boolean, a
 * timestamp, or a display name, sourced from
 * src/social/publishing/readiness.ts (LOCAL-ONLY, never contacts either
 * provider) and src/social/providers/x/oauth/connection-status.ts. No
 * "test post" action here either.
 */
export function SocialProviderReadinessCard({ readiness, xConnection, xReadyToConnect }: SocialProviderReadinessCardProps) {
  const threadsEntry = readiness.find((entry) => entry.platform === "threads");
  const publishingEnabled = readiness[0]?.publishingEnabled ?? false;

  return (
    <AdminCard title="Publishing Readiness">
      <div className="space-y-4">
        <XConnectionPanel summary={xConnection} readyToConnect={xReadyToConnect} />

        <div className="border-t border-line pt-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink-900">Threads</span>
            <Badge tone={threadsEntry?.configured ? "save" : "neutral"}>
              {threadsEntry?.configured ? "Configured" : "Not Configured"}
            </Badge>
          </div>
        </div>

        <div className="border-t border-line pt-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-ink-900">Social Publishing</span>
            <Badge tone={publishingEnabled ? "save" : "neutral"}>{publishingEnabled ? "Enabled" : "Disabled"}</Badge>
          </div>
        </div>
      </div>
    </AdminCard>
  );
}

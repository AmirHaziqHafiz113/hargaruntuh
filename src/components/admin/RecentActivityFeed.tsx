import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import { formatDateTime } from "@/lib/format";
import type { RecentActivityEvent } from "@/lib/admin/types";

interface RecentActivityFeedProps {
  events: RecentActivityEvent[];
}

/**
 * Admin IA cleanup, section 5B: the Dashboard's compact replacement for the
 * old "Recent Import Runs" / "Recent Deal Activity" full tables — a single
 * merged, chronological list (src/lib/admin/dashboard.ts's
 * buildRecentActivityFeed), capped at ~5 events by the caller. The full
 * history for each kind stays one click away at its own page (the "View
 * all imports →" / "Review deals →" links the Dashboard page itself adds).
 */
export function RecentActivityFeed({ events }: RecentActivityFeedProps) {
  if (events.length === 0) {
    return <p className="text-sm text-ink-500">No recent activity yet.</p>;
  }

  return (
    <ul className="divide-y divide-line">
      {events.map((event) => {
        const row = (
          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-ink-900">
                <Badge tone={event.kind === "import" ? "info" : "save"}>
                  {event.kind === "import" ? "Import" : "Deal"}
                </Badge>
                <span className="truncate">{event.title}</span>
              </p>
              <p className="mt-0.5 truncate text-xs text-ink-500">{event.detail}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <Badge tone={statusBadgeTone(event.status)}>{event.status}</Badge>
              <span className="text-xs text-ink-400">{formatDateTime(event.timestamp)}</span>
            </div>
          </div>
        );

        return (
          <li key={event.id}>
            {event.href ? (
              <Link href={event.href} className="block rounded-lg hover:bg-canvas">
                {row}
              </Link>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ul>
  );
}

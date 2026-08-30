import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { EVENT_TYPE_LABELS, SEVERITY_DISPLAY } from "@/lib/admin/operations/status-display";
import type { AdminOperationalEventRow } from "@/lib/admin/operations/types";
import { formatDateTime } from "@/lib/format";

import { AcknowledgeEventButton } from "./AcknowledgeEventButton";

interface OperationalEventsTableProps {
  events: AdminOperationalEventRow[];
}

/**
 * Section C — Recent Operational Events. `metadata` renders as plain
 * key:value text, never dangerouslySetInnerHTML — it is already sanitized
 * server-side (src/operations/monitoring/sanitize.ts) before it was ever
 * stored, but this is a second, independent reason it can never execute as
 * markup even if that ever changed.
 */
export function OperationalEventsTable({ events }: OperationalEventsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1300px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Time</th>
            <th scope="col" className="py-2 pr-4 font-medium">Severity</th>
            <th scope="col" className="py-2 pr-4 font-medium">Type</th>
            <th scope="col" className="py-2 pr-4 font-medium">Source</th>
            <th scope="col" className="py-2 pr-4 font-medium">Summary</th>
            <th scope="col" className="py-2 pr-4 font-medium">Details</th>
            <th scope="col" className="py-2 pr-4 font-medium">Acknowledged</th>
            <th scope="col" className="py-2 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => {
            const severity = SEVERITY_DISPLAY[event.severity];
            const metadataEntries = Object.entries(event.metadata);

            return (
              <tr key={event.id} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">{formatDateTime(event.occurredAt)}</td>
                <td className="py-2.5 pr-4">
                  <Badge tone={severity.tone}>{severity.label}</Badge>
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-700">{EVENT_TYPE_LABELS[event.eventType]}</td>
                <td className="py-2.5 pr-4 text-xs">
                  {event.sourceId && event.sourceName ? (
                    <Link
                      href={`/admin/imports?source=${encodeURIComponent(event.sourceId)}`}
                      className="font-semibold text-brand-600 hover:underline"
                    >
                      {event.sourceName}
                    </Link>
                  ) : (
                    <span className="text-ink-300">—</span>
                  )}
                </td>
                <td className="max-w-64 truncate py-2.5 pr-4 text-xs text-ink-900" title={event.summary}>
                  {event.summary}
                </td>
                <td className="max-w-56 py-2.5 pr-4 text-[11px] text-ink-500">
                  {metadataEntries.length === 0 ? (
                    <span className="text-ink-300">—</span>
                  ) : (
                    <ul className="space-y-0.5">
                      {metadataEntries.map(([key, value]) => (
                        <li key={key} className="truncate" title={`${key}: ${String(value)}`}>
                          <span className="font-medium text-ink-700">{key}:</span> {String(value)}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="py-2.5 pr-4 text-xs text-ink-500 tabular-nums">
                  {event.acknowledgedAt ? formatDateTime(event.acknowledgedAt) : "Not acknowledged"}
                </td>
                <td className="py-2.5">
                  {event.acknowledgedAt ? (
                    <span className="text-xs text-ink-300">—</span>
                  ) : (
                    <AcknowledgeEventButton eventId={event.id} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

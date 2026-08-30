"use client";

import { useActionState } from "react";

import { acknowledgeAllFilteredOperationalEvents } from "@/lib/admin/operations/actions";
import { IDLE_OPERATIONS_ACTION_STATE } from "@/lib/admin/operations/types";
import type { AdminOperationalEventFilters } from "@/lib/admin/operations/types";

interface AcknowledgeAllFilteredFormProps {
  filters: AdminOperationalEventFilters;
}

/**
 * "Mark all currently filtered events acknowledged" (task section 8) —
 * intentionally scoped to the structured filters only (severity/type/
 * source/time range), never the free-text search — see
 * acknowledgeAllFilteredOperationalEvents' own doc for why. Confirmed via a
 * plain browser confirm(), since this is a bigger blast radius than
 * acknowledging one event.
 */
export function AcknowledgeAllFilteredForm({ filters }: AcknowledgeAllFilteredFormProps) {
  const [state, formAction, isPending] = useActionState(
    acknowledgeAllFilteredOperationalEvents,
    IDLE_OPERATIONS_ACTION_STATE
  );

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (!window.confirm("Acknowledge ALL unacknowledged events matching the current filters?")) {
          event.preventDefault();
        }
      }}
      className="flex items-center gap-3"
    >
      <input type="hidden" name="severity" value={filters.severity} />
      <input type="hidden" name="eventType" value={filters.eventType} />
      <input type="hidden" name="sourceId" value={filters.sourceId ?? ""} />
      <input type="hidden" name="acknowledged" value={filters.acknowledged} />
      <input type="hidden" name="timeRange" value={filters.timeRange} />

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-xs font-semibold whitespace-nowrap text-ink-700 hover:border-brand-300 hover:text-brand-600 disabled:opacity-50"
      >
        {isPending ? "Acknowledging..." : "Acknowledge All (Filtered)"}
      </button>

      {state.status === "ok" ? (
        <p className="text-xs text-save-700">{state.acknowledgedCount ?? 0} events acknowledged.</p>
      ) : null}
      {state.status === "error" ? <p className="text-xs text-danger-600">{state.message}</p> : null}
    </form>
  );
}

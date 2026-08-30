"use client";

import { useActionState } from "react";

import {
  disableSourceScheduleAction,
  enableSourceScheduleAction,
  updateSourceScheduleIntervalAction,
} from "@/lib/admin/imports/schedule-actions";
import { IDLE_SCHEDULE_ACTION_STATE } from "@/lib/admin/imports/types";
import { SCHEDULE_INTERVAL_OPTIONS } from "@/operations/scheduler/intervals";

interface ManageSourceScheduleControlsProps {
  sourceId: string;
  sourceName: string;
  scheduleEnabled: boolean;
  /** Null when scheduling is currently disabled — the `<select>` then falls back to DEFAULT_INTERVAL_MINUTES. */
  currentIntervalMinutes: number | null;
}

const DEFAULT_INTERVAL_MINUTES = 60;

/**
 * Only ever rendered for a super_admin viewing a source the server has
 * already confirmed is schedulable (AdminSourcesTable re-checks both the
 * role and getSourceSchedulingCapability server-side — this component being
 * absent for anyone else is not the authorization boundary; every action it
 * calls re-checks requireAdmin() + super_admin itself).
 *
 * One island covering both the interval selector (shared between "Enable
 * Schedule" and "Change Interval" — only the bound action and button label
 * differ, driven by `scheduleEnabled`) and, when already enabled, a
 * separate "Disable Schedule" form. The `<select>` is intentionally
 * uncontrolled (`defaultValue`): there is no need to track its value in
 * React state, since the browser already does and a submitted form reads
 * the live DOM value regardless.
 */
export function ManageSourceScheduleControls({
  sourceId,
  sourceName,
  scheduleEnabled,
  currentIntervalMinutes,
}: ManageSourceScheduleControlsProps) {
  const boundIntervalAction = (scheduleEnabled ? updateSourceScheduleIntervalAction : enableSourceScheduleAction).bind(
    null,
    sourceId
  );
  const [intervalState, intervalFormAction, isIntervalPending] = useActionState(
    boundIntervalAction,
    IDLE_SCHEDULE_ACTION_STATE
  );

  const boundDisableAction = disableSourceScheduleAction.bind(null, sourceId);
  const [disableState, disableFormAction, isDisablePending] = useActionState(
    boundDisableAction,
    IDLE_SCHEDULE_ACTION_STATE
  );

  return (
    <div className="space-y-2">
      <form
        action={intervalFormAction}
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          if (!scheduleEnabled && !window.confirm(`Enable scheduling for "${sourceName}"?`)) {
            event.preventDefault();
          }
        }}
      >
        <select
          name="intervalMinutes"
          defaultValue={currentIntervalMinutes ?? DEFAULT_INTERVAL_MINUTES}
          className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink-900"
        >
          {SCHEDULE_INTERVAL_OPTIONS.map((option) => (
            <option key={option.minutes} value={option.minutes}>
              {option.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={isIntervalPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isIntervalPending ? "Saving..." : scheduleEnabled ? "Change Interval" : "Enable Schedule"}
        </button>
      </form>

      {intervalState.status !== "idle" ? (
        <p className={`max-w-56 text-[11px] ${intervalState.status === "ok" ? "text-save-700" : "text-danger-600"}`}>
          {intervalState.message}
        </p>
      ) : null}

      {scheduleEnabled ? (
        <form
          action={disableFormAction}
          onSubmit={(event) => {
            if (!window.confirm(`Disable scheduling for "${sourceName}"?`)) {
              event.preventDefault();
            }
          }}
        >
          <button
            type="submit"
            disabled={isDisablePending}
            className="inline-flex h-8 items-center justify-center rounded-lg border border-danger-600/30 px-3 text-xs font-semibold whitespace-nowrap text-danger-700 hover:bg-danger-50 disabled:opacity-50"
          >
            {isDisablePending ? "Disabling..." : "Disable Schedule"}
          </button>
        </form>
      ) : null}

      {disableState.status !== "idle" ? (
        <p className={`max-w-56 text-[11px] ${disableState.status === "ok" ? "text-save-700" : "text-danger-600"}`}>
          {disableState.message}
        </p>
      ) : null}
    </div>
  );
}

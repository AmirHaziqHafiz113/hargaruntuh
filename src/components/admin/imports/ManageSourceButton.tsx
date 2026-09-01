"use client";

import { useActionState, useEffect, useState, useTransition } from "react";

import { AdminModal } from "@/components/admin/ui/AdminModal";
import {
  deactivateRetailerAction,
  disableWatchTargetAction,
  reactivateRetailerAction,
  reactivateWatchTargetAction,
  updateRetailerAction,
} from "@/lib/admin/retailers/manage-actions";
import { listWatchTargetsForAdmin, type AdminWatchTargetRow } from "@/lib/admin/retailers/manage-queries";
import {
  IDLE_SET_RETAILER_ACTIVE_STATE,
  IDLE_UPDATE_RETAILER_STATE,
  IDLE_WATCH_TARGET_ACTION_STATE,
} from "@/lib/admin/retailers/manage-types";
import { formatDateTime } from "@/lib/format";

interface ManageSourceButtonProps {
  sourceId: string;
  sourceName: string;
  isActive: boolean;
  rootUrl: string | null;
}

function EditRetailerForm({ sourceId, sourceName, rootUrl }: { sourceId: string; sourceName: string; rootUrl: string | null }) {
  const boundAction = updateRetailerAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_UPDATE_RETAILER_STATE);

  return (
    <form action={formAction} className="space-y-3">
      <div>
        <label htmlFor="manage-name" className="mb-1 block text-xs font-medium text-ink-500">
          Retailer Name
        </label>
        <input
          id="manage-name"
          name="name"
          type="text"
          defaultValue={sourceName}
          maxLength={200}
          className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="manage-root-url" className="mb-1 block text-xs font-medium text-ink-500">
          Root Website URL
        </label>
        <input
          id="manage-root-url"
          name="rootUrl"
          type="url"
          defaultValue={rootUrl ?? ""}
          maxLength={2048}
          className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
        <p className="mt-1 text-[11px] text-ink-400">
          Changing this narrows/widens which discovered pages are in scope. Existing history is never deleted; watch
          targets outside the new scope simply stop being watched.
        </p>
      </div>

      {state.status === "error" ? <p className="text-sm text-danger-600">{state.message}</p> : null}
      {state.status === "ok" ? <p className="text-sm font-semibold text-save-700">{state.message}</p> : null}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {isPending ? "Saving..." : "Save Changes"}
        </button>
      </div>
    </form>
  );
}

function DeactivateControl({ sourceId, isActive }: { sourceId: string; isActive: boolean }) {
  const boundAction = (isActive ? deactivateRetailerAction : reactivateRetailerAction).bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_SET_RETAILER_ACTIVE_STATE);

  return (
    <div className="flex items-center justify-between rounded-lg border border-line p-3">
      <div>
        <p className="text-sm font-semibold text-ink-900">{isActive ? "Active" : "Deactivated"}</p>
        <p className="text-[11px] text-ink-400">
          {isActive
            ? "Deactivating stops discovery, watching, and scheduling for this source. History is preserved."
            : "Reactivating resumes normal operation."}
        </p>
        {state.status === "error" ? <p className="mt-1 text-[11px] text-danger-600">{state.message}</p> : null}
      </div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (
            isActive &&
            !window.confirm("Deactivate this retailer? Discovery, watching, and scheduling stop; all history is kept.")
          ) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className={
            isActive
              ? "inline-flex h-8 items-center justify-center rounded-lg border border-danger-300 px-3 text-xs font-semibold text-danger-600 hover:bg-danger-50 disabled:opacity-50"
              : "inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
          }
        >
          {isPending ? "Working..." : isActive ? "Deactivate" : "Reactivate"}
        </button>
      </form>
    </div>
  );
}

function ReactivateWatchTargetButton({ sourceId, pageId }: { sourceId: string; pageId: string }) {
  const boundAction = reactivateWatchTargetAction.bind(null, sourceId, pageId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_WATCH_TARGET_ACTION_STATE);

  if (state.status === "ok") {
    return <span className="text-[11px] text-save-700">Re-enabled</span>;
  }

  return (
    <form action={formAction} className="flex items-center gap-2">
      <span className="text-[11px] text-ink-400">Disabled</span>
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-7 items-center justify-center rounded-lg border border-brand-300 px-2 text-[11px] font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
      >
        {isPending ? "..." : "Re-enable"}
      </button>
      {state.status === "error" ? <p className="text-[10px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}

function WatchTargetRowActions({ sourceId, pageId }: { sourceId: string; pageId: string }) {
  const boundAction = disableWatchTargetAction.bind(null, sourceId, pageId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_WATCH_TARGET_ACTION_STATE);

  if (state.status === "ok") {
    return <ReactivateWatchTargetButton sourceId={sourceId} pageId={pageId} />;
  }

  return (
    <form action={formAction}>
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-7 items-center justify-center rounded-lg border border-line px-2 text-[11px] font-semibold text-ink-700 hover:border-danger-300 hover:text-danger-600 disabled:opacity-50"
      >
        {isPending ? "..." : "Stop Watching"}
      </button>
      {state.status === "error" ? <p className="mt-1 text-[10px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}

function WatchTargetsList({ sourceId }: { sourceId: string }) {
  const [targets, setTargets] = useState<AdminWatchTargetRow[] | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      const result = await listWatchTargetsForAdmin(sourceId);

      setTargets(result.status === "ok" ? result.targets : []);
    });
  }, [sourceId]);

  if (isPending || targets === null) {
    return <p className="text-xs text-ink-400">Loading watch targets...</p>;
  }

  if (targets.length === 0) {
    return <p className="text-xs text-ink-400">No active watch targets yet.</p>;
  }

  return (
    <ul className="space-y-1.5">
      {targets.map((target) => (
        <li key={target.pageId} className="flex items-center justify-between gap-2 rounded-lg border border-line p-2 text-xs">
          <div className="min-w-0">
            <p className="truncate font-medium text-ink-900" title={target.url}>
              {target.url}
            </p>
            <p className="text-[11px] text-ink-400">
              {target.lastCheckedAt ? `Last checked ${formatDateTime(target.lastCheckedAt)}` : "Never checked yet"}
            </p>
          </div>
          <WatchTargetRowActions sourceId={sourceId} pageId={target.pageId} />
        </li>
      ))}
    </ul>
  );
}

/**
 * "Manage" panel (Part K) — retailer details, edit, deactivate/reactivate,
 * and watch-target list/disable in one compact modal, rather than giant
 * inline forms in the Sources table row.
 */
export function ManageSourceButton({ sourceId, sourceName, isActive, rootUrl }: ManageSourceButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-3 text-xs font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
      >
        Manage
      </button>

      {open ? (
        <AdminModal title={`Manage ${sourceName}`} onClose={() => setOpen(false)} widthClassName="max-w-xl">
          <div className="space-y-5">
            <section className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-ink-500 uppercase">Details</h3>
              <EditRetailerForm sourceId={sourceId} sourceName={sourceName} rootUrl={rootUrl} />
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-ink-500 uppercase">Status</h3>
              <DeactivateControl sourceId={sourceId} isActive={isActive} />
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-semibold tracking-wide text-ink-500 uppercase">Watch Targets</h3>
              <WatchTargetsList sourceId={sourceId} />
            </section>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
              >
                Close
              </button>
            </div>
          </div>
        </AdminModal>
      ) : null}
    </>
  );
}

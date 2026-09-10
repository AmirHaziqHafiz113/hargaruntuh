"use client";

import { useActionState, useEffect, useState, useTransition } from "react";

import { AdminModal } from "@/components/admin/ui/AdminModal";
import { NEEDS_ATTENTION_EXPLANATION } from "@/lib/admin/imports/retailer-status";
import { addRetailerAction } from "@/lib/admin/retailers/actions";
import { scanRetailerForDealsAction } from "@/lib/admin/retailers/scan-actions";
import { IDLE_SCAN_RETAILER_STATE, type ScanRetailerActionState } from "@/lib/admin/retailers/scan-types";
import { IDLE_ADD_RETAILER_STATE } from "@/lib/admin/retailers/types";

interface ScanningPhaseProps {
  dataSourceId: string;
  onDone: () => void;
}

/**
 * Step 0 Part 2's automatic post-create scan — fired once, as soon as this
 * mounts, via the SAME scanRetailerForDealsAction "Scan Now" uses (Part 3:
 * one orchestration path, not two). Calling the server function directly
 * inside startTransition (rather than binding it into another
 * useActionState + hidden auto-submitted form) is the same pattern this
 * codebase's ManageSourceButton.tsx already uses for a server read
 * triggered by mount, applied here to a mutation instead.
 */
function ScanningPhase({ dataSourceId, onDone }: ScanningPhaseProps) {
  const [scanState, setScanState] = useState<ScanRetailerActionState>(IDLE_SCAN_RETAILER_STATE);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      const result = await scanRetailerForDealsAction(dataSourceId, IDLE_SCAN_RETAILER_STATE, new FormData());

      setScanState(result);
    });
    // dataSourceId is stable for the lifetime of this component (a fresh
    // ScanningPhase mounts per retailer creation) — intentionally
    // triggered once on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isPending || scanState.status === "idle") {
    return (
      <div className="space-y-3">
        <p className="text-sm font-semibold text-save-700">Retailer added.</p>
        <p className="text-sm text-ink-500">Scanning for deal pages...</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-save-700">Retailer added.</p>

      {scanState.status === "ok" ? (
        <div className="space-y-1 text-sm text-ink-700">
          <p>{scanState.summary.pagesDiscovered} pages discovered.</p>
          <p>{scanState.summary.candidatesAnalyzed} pages analyzed.</p>
          <p>
            {scanState.summary.dealPagesRegistered} deal page{scanState.summary.dealPagesRegistered === 1 ? "" : "s"} found.
          </p>
          <p className={scanState.summary.dealPagesRegistered > 0 ? "font-semibold text-save-700" : "font-semibold text-amber-700"}>
            {scanState.summary.dealPagesRegistered > 0
              ? "Monitoring started automatically."
              : NEEDS_ATTENTION_EXPLANATION}
          </p>
        </div>
      ) : scanState.status === "ai_unavailable" ? (
        <p className="text-sm text-amber-700">{scanState.message}</p>
      ) : (
        <p className="text-sm text-danger-600">{scanState.message ?? "Scan failed. You can retry with Scan Now later."}</p>
      )}

      <div className="flex items-center justify-end pt-1">
        <button
          type="button"
          onClick={onDone}
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
        >
          Done
        </button>
      </div>
    </div>
  );
}

interface AddRetailerFormProps {
  onClose: () => void;
}

/**
 * Two fields only (task Phase 1 scope): retailer name + root website URL.
 * No configuration/crawl-strategy fields — those are later phases. The URL
 * is never fetched, rendered as a link, or otherwise used client-side; it
 * is only ever submitted as plain form data to addRetailerAction, which
 * validates it server-side (src/operations/retailers/url.ts).
 *
 * On a genuine new creation (dataSourceId set), automatically transitions
 * into ScanningPhase (Step 0 Part 2) — the admin never needs to separately
 * click Discover/Scan after adding a retailer. On the idempotent
 * "already exists" outcome (dataSourceId null), no scan is triggered — a
 * duplicate submit should never have a surprising side effect.
 */
function AddRetailerForm({ onClose }: AddRetailerFormProps) {
  const [state, formAction, isPending] = useActionState(addRetailerAction, IDLE_ADD_RETAILER_STATE);

  if (state.status === "ok" && state.dataSourceId) {
    return <ScanningPhase dataSourceId={state.dataSourceId} onDone={onClose} />;
  }

  if (state.status === "ok") {
    return (
      <div className="space-y-4">
        <p className="text-sm font-semibold text-save-700">{state.message}</p>
        <div className="flex items-center justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <p className="text-xs text-ink-500">
        Add a retailer website. Cheapskit will automatically discover deal pages and start monitoring them.
      </p>

      <div>
        <label htmlFor="retailer-name" className="mb-1 block text-xs font-medium text-ink-500">
          Retailer Name
        </label>
        <input
          id="retailer-name"
          name="name"
          type="text"
          required
          maxLength={200}
          placeholder="Harvey Norman Malaysia"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      <div>
        <label htmlFor="retailer-root-url" className="mb-1 block text-xs font-medium text-ink-500">
          Root Website URL
        </label>
        <input
          id="retailer-root-url"
          name="rootUrl"
          type="url"
          required
          maxLength={2048}
          placeholder="https://www.harveynorman.com.my/"
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
        />
      </div>

      {state.status === "error" ? <p className="text-sm text-danger-600">{state.message}</p> : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {isPending ? "Adding..." : "Add Retailer"}
        </button>
      </div>
    </form>
  );
}

/** The "Add Retailer" button + modal for /admin/sources. */
export function AddRetailerButton() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
      >
        Add Retailer
      </button>

      {open ? (
        <AdminModal title="Add Retailer" onClose={() => setOpen(false)} widthClassName="max-w-md">
          <AddRetailerForm onClose={() => setOpen(false)} />
        </AdminModal>
      ) : null}
    </>
  );
}

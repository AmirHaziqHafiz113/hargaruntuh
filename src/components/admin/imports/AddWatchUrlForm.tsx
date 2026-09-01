"use client";

import { useActionState } from "react";

import { addWatchUrlAction } from "@/lib/admin/retailers/watch-url-actions";
import { IDLE_ADD_WATCH_URL_STATE } from "@/lib/admin/retailers/watch-url-types";

interface AddWatchUrlFormProps {
  sourceId: string;
}

/**
 * Explicitly registers one admin-known deal hub URL as a watch target,
 * verified with one real fetch (src/watcher/register-watch-url.ts) before
 * anything is written — independent of "Discover Site" (DiscoverSiteButton),
 * neither requires the other. See task item 6/9: bounded/heuristic discovery
 * can permanently miss or misclassify a page an admin has already verified
 * via the Watch Diagnostic; this is the escape hatch.
 */
export function AddWatchUrlForm({ sourceId }: AddWatchUrlFormProps) {
  const boundAction = addWatchUrlAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_ADD_WATCH_URL_STATE);

  return (
    <div className="mt-1.5">
      <form action={formAction} className="flex items-center gap-1">
        <input
          type="url"
          name="url"
          required
          placeholder="https://.../hot-deals/"
          className="h-7 w-36 rounded border border-line px-1.5 text-[11px]"
        />
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-7 shrink-0 items-center justify-center rounded-lg border border-brand-300 px-2 text-[11px] font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Adding..." : "Add Watch URL"}
        </button>
      </form>

      {state.status === "error" ? <p className="mt-1 max-w-48 text-[11px] text-danger-600">{state.message}</p> : null}

      {state.status === "ok" ? (
        <div className="mt-1 max-w-48 space-y-0.5 text-[11px] text-save-700">
          <p className="font-semibold">Watch page added. It will be checked automatically.</p>
          {state.promoted ? <p className="text-ink-500">Previously classified as a non-sale page — now active.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

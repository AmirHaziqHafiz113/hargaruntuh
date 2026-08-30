"use client";

import { useActionState } from "react";

import { disconnectXAction } from "@/lib/admin/social/x-connection-actions";
import { IDLE_SOCIAL_ACTION_STATE } from "@/lib/admin/social/types";

/** Same shape as src/components/admin/social/SocialActionButton.tsx, without an id bind — this action is provider-scoped ("x"), not post-scoped. */
export function DisconnectXButton() {
  const [state, formAction, isPending] = useActionState(disconnectXAction, IDLE_SOCIAL_ACTION_STATE);

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (!window.confirm("Disconnect X? Publishing to X will stop immediately.")) {
          event.preventDefault();
        }
      }}
    >
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-danger-600/20 px-3 text-xs font-semibold whitespace-nowrap text-danger-600 hover:bg-danger-50 disabled:opacity-50"
      >
        {isPending ? "..." : "Disconnect"}
      </button>

      {state.status === "error" ? <p className="mt-1 text-[11px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}

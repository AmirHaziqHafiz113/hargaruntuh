"use client";

import { useActionState, useEffect, useState } from "react";

import { AdminModal } from "@/components/admin/ui/AdminModal";
import { createManualSocialPostAction } from "@/lib/admin/social/actions";
import { IDLE_SOCIAL_ACTION_STATE } from "@/lib/admin/social/types";
import { cn } from "@/lib/utils";
import { MANUAL_POST_MAX_LENGTH, MANUAL_POST_PLATFORMS, type ManualPostPlatform } from "@/social/validation";

import { SocialPostPreviewCard } from "./SocialPostPreviewCard";

const PLATFORM_LABEL: Record<ManualPostPlatform, string> = { x: "X", threads: "Threads" };

interface ManualSocialPostFormProps {
  onClose: () => void;
}

/**
 * The composer itself (task Part J/K). TEXT ONLY, X/Threads ONLY — see
 * src/lib/admin/social/actions.ts#createManualSocialPostAction (the real
 * enforcement point; this component's own maxLength/counter are UX
 * convenience only). Always creates `pending_review` — never publishes,
 * never skips review: Create -> Pending Review -> Approve -> Schedule ->
 * Outbox, reusing the exact same lifecycle/actions every other social post
 * already goes through (src/social/lifecycle.ts).
 */
function ManualSocialPostForm({ onClose }: ManualSocialPostFormProps) {
  const [state, formAction, isPending] = useActionState(createManualSocialPostAction, IDLE_SOCIAL_ACTION_STATE);
  const [platform, setPlatform] = useState<ManualPostPlatform>("x");
  const [text, setText] = useState("");
  const maxLength = MANUAL_POST_MAX_LENGTH[platform];
  const nearLimit = text.length >= maxLength - 20;

  useEffect(() => {
    if (state.status === "ok") {
      onClose();
    }
  }, [state.status, onClose]);

  return (
    <form action={formAction} className="space-y-4">
      <div>
        <span className="mb-1 block text-xs font-medium text-ink-500">Platform</span>
        <div className="flex gap-2">
          {MANUAL_POST_PLATFORMS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setPlatform(value)}
              aria-pressed={platform === value}
              className={cn(
                "inline-flex h-9 flex-1 items-center justify-center rounded-lg border text-sm font-semibold",
                platform === value
                  ? "border-brand-500 bg-brand-50 text-brand-700"
                  : "border-line text-ink-700 hover:border-brand-300"
              )}
            >
              {PLATFORM_LABEL[value]}
            </button>
          ))}
        </div>
        <input type="hidden" name="platform" value={platform} />
      </div>

      <div>
        <label htmlFor="manual-post-text" className="mb-1 block text-xs font-medium text-ink-500">
          Post Text
        </label>
        <textarea
          id="manual-post-text"
          name="text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={5}
          maxLength={maxLength}
          placeholder="What's the deal?"
          className="w-full rounded-lg border border-line bg-surface p-2 text-sm text-ink-900"
        />
        <div className="mt-1 flex items-center justify-between">
          <span className={cn("text-xs tabular-nums", nearLimit ? "text-warn-600" : "text-ink-400")}>
            {text.length} / {maxLength}
          </span>
        </div>
      </div>

      <div>
        <label htmlFor="manual-post-scheduled-at" className="mb-1 block text-xs font-medium text-ink-500">
          Scheduled Time (optional)
        </label>
        <input
          id="manual-post-scheduled-at"
          name="scheduledAt"
          type="datetime-local"
          defaultValue=""
          className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        />
        <p className="mt-1 text-[11px] text-ink-400">
          Leave empty for now — the post starts in Pending Review either way, and can be scheduled after approval.
        </p>
      </div>

      <div>
        <p className="mb-1 text-xs font-medium text-ink-500">Preview</p>
        <SocialPostPreviewCard platform={platform} text={text} />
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
          disabled={isPending || text.trim().length === 0}
          className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {isPending ? "Creating..." : "Create Post"}
        </button>
      </div>
    </form>
  );
}

/** The "Create Manual Post" button + modal (task Part J) — the one client island /admin/social's otherwise server-rendered page needs. */
export function CreateManualSocialPostButton() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
      >
        Create Manual Post
      </button>

      {open ? (
        <AdminModal title="Create Manual Post" onClose={() => setOpen(false)} widthClassName="max-w-lg">
          <ManualSocialPostForm onClose={() => setOpen(false)} />
        </AdminModal>
      ) : null}
    </>
  );
}

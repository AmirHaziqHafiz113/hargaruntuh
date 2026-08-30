"use client";

import { useActionState, useState } from "react";

import { updateSocialPostCaption } from "@/lib/admin/social/actions";
import { IDLE_SOCIAL_ACTION_STATE } from "@/lib/admin/social/types";
import { MAX_CAPTION_LENGTH } from "@/social/validation";

interface SocialCaptionEditorProps {
  id: string;
  caption: string;
}

/**
 * A plain textarea — no rich text editor, per this task's own instruction.
 * Only rendered for draft/pending_review posts (see AdminSocialTable — an
 * approved post's caption is locked until returned to review). Server-side
 * validation (trim, non-empty, max length) is the real gate
 * (src/social/validation.ts, re-checked in updateSocialPostCaption); the
 * character counter here is just a convenience, not the enforcement.
 */
export function SocialCaptionEditor({ id, caption }: SocialCaptionEditorProps) {
  const boundAction = updateSocialPostCaption.bind(null, id);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_SOCIAL_ACTION_STATE);
  const [draft, setDraft] = useState(caption);

  return (
    <form action={formAction} className="flex flex-col gap-1.5">
      <textarea
        name="caption"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        rows={6}
        maxLength={MAX_CAPTION_LENGTH}
        className="w-full min-w-64 rounded-lg border border-line bg-surface p-2 text-xs whitespace-pre-wrap text-ink-900"
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-ink-400 tabular-nums">
          {draft.length} / {MAX_CAPTION_LENGTH}
        </span>
        <button
          type="submit"
          disabled={isPending || draft.trim().length === 0}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-3 text-xs font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600 disabled:opacity-50"
        >
          {isPending ? "..." : "Save Caption"}
        </button>
      </div>
      {state.status === "error" ? <p className="text-[11px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}

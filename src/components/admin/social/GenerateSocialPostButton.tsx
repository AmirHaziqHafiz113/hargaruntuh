"use client";

import { useActionState } from "react";

import { generateSocialPostForDeal } from "@/lib/admin/social/actions";
import { IDLE_SOCIAL_ACTION_STATE } from "@/lib/admin/social/types";
import { SOCIAL_PLATFORMS } from "@/social/types";

const PLATFORM_LABELS: Record<(typeof SOCIAL_PLATFORMS)[number], string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  telegram: "Telegram",
  x: "X",
  threads: "Threads",
};

interface GenerateSocialPostButtonProps {
  dealId: string;
}

/**
 * The compact "Create Social Post" action for /admin/deals (section 13 of
 * this task: "a small action/link... do not clutter the deals table") and
 * for /admin/social itself. A one-row inline form: platform select + submit
 * — never a separate page, per this task's "avoid over-engineering"
 * guidance. Calls createSocialCandidatesForDeal (src/social/service.ts) via
 * the generateSocialPostForDeal server action; that service is itself
 * idempotent (src/social/service.ts's own doc), so a duplicate click is
 * always safe.
 */
export function GenerateSocialPostButton({ dealId }: GenerateSocialPostButtonProps) {
  const boundAction = generateSocialPostForDeal.bind(null, dealId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_SOCIAL_ACTION_STATE);

  if (state.status === "ok") {
    return <p className="text-xs font-semibold text-save-600">Social post created.</p>;
  }

  return (
    <form action={formAction} className="flex items-center gap-1.5">
      <select
        name="platform"
        defaultValue="facebook"
        aria-label="Platform"
        className="h-8 rounded-lg border border-line bg-surface px-1.5 text-xs text-ink-900"
      >
        {SOCIAL_PLATFORMS.map((platform) => (
          <option key={platform} value={platform}>
            {PLATFORM_LABELS[platform]}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-2.5 text-xs font-semibold whitespace-nowrap text-ink-700 hover:border-brand-300 hover:text-brand-600 disabled:opacity-50"
      >
        {isPending ? "..." : "Create Social Post"}
      </button>
      {state.status === "error" ? <p className="text-[11px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}

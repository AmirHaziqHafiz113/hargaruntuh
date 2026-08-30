import type { ManualPostPlatform } from "@/social/validation";

interface SocialPostPreviewCardProps {
  platform: ManualPostPlatform;
  text: string;
}

/**
 * A lightweight, approximate preview card for the manual composer (task's
 * own Part K — "show an approximate X-style/Threads-style text card...
 * this is visual preview only. Do NOT imitate provider UI pixel-perfectly.
 * Do NOT fetch provider data."). Every value here is either static
 * placeholder text ("Cheapskit" / "@cheapskit") or the admin's own
 * in-progress draft — never a real API call, never real account data.
 */
export function SocialPostPreviewCard({ platform, text }: SocialPostPreviewCardProps) {
  const displayText = text.length > 0 ? text : "Your post will appear here…";

  if (platform === "threads") {
    return (
      <div className="rounded-2xl border border-line bg-surface p-3">
        <div className="flex items-start gap-2.5">
          <div className="h-8 w-8 shrink-0 rounded-full bg-ink-900" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink-900">cheapskit</p>
            <p className={`mt-0.5 whitespace-pre-wrap text-sm ${text.length > 0 ? "text-ink-900" : "text-ink-400"}`}>
              {displayText}
            </p>
            <p className="mt-1.5 text-xs text-ink-400">now</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-start gap-2.5">
        <div className="h-9 w-9 shrink-0 rounded-full bg-ink-200" />
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <span className="font-bold text-ink-900">Cheapskit</span>{" "}
            <span className="text-ink-400">@cheapskit · now</span>
          </p>
          <p className={`mt-0.5 whitespace-pre-wrap text-sm ${text.length > 0 ? "text-ink-900" : "text-ink-400"}`}>
            {displayText}
          </p>
        </div>
      </div>
    </div>
  );
}

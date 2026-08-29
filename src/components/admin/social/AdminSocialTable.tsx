import Link from "next/link";

import {
  approveSocialPost,
  cancelSocialPost,
  cancelSocialPostSchedule,
  rejectSocialPost,
  retrySocialPost,
  returnSocialPostToDraft,
  returnSocialPostToReview,
  submitSocialPostForReview,
} from "@/lib/admin/social/actions";
import type { AdminSocialPostRow } from "@/lib/admin/social/types";
import { formatDateTime } from "@/lib/format";
import { getAvailableSocialActions, isCaptionEditable, type SocialAdminAction } from "@/social/lifecycle";
import type { SocialGenerationSource } from "@/social/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";

/** Task section 8: "make it clear whether a post was manually created or automatically generated." */
const GENERATION_SOURCE_LABELS: Record<SocialGenerationSource, string> = {
  manual: "Manual",
  automated: "Automatik",
};

const GENERATION_SOURCE_TONE: Record<SocialGenerationSource, "neutral" | "custom"> = {
  manual: "neutral",
  automated: "custom",
};

import { SocialActionButton } from "./SocialActionButton";
import { SocialCaptionEditor } from "./SocialCaptionEditor";
import { SocialScheduleForm } from "./SocialScheduleForm";

const STATUS_LABELS: Record<AdminSocialPostRow["status"], string> = {
  draft: "Draf",
  pending_review: "Menunggu Semakan",
  approved: "Diluluskan",
  scheduled: "Dijadualkan",
  publishing: "Sedang Diterbitkan",
  published: "Diterbitkan",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
  failed: "Gagal",
};

const STATUS_TONE: Record<AdminSocialPostRow["status"], string> = {
  draft: "text-ink-500",
  pending_review: "text-amber-700",
  approved: "text-brand-600",
  scheduled: "text-brand-600",
  publishing: "text-amber-700",
  published: "text-save-600",
  rejected: "text-red-600",
  cancelled: "text-ink-400",
  failed: "text-red-600",
};

const SIMPLE_ACTION_CONFIG: Partial<
  Record<SocialAdminAction, { label: string; action: typeof approveSocialPost; confirmMessage?: string; tone?: "default" | "danger" }>
> = {
  "submit-for-review": { label: "Hantar Semakan", action: submitSocialPostForReview },
  "return-to-draft": { label: "Kembali ke Draf", action: returnSocialPostToDraft },
  approve: { label: "Luluskan", action: approveSocialPost },
  reject: { label: "Tolak", action: rejectSocialPost, confirmMessage: "Tolak pos sosial ini?", tone: "danger" },
  "return-to-review": { label: "Kembali Semak", action: returnSocialPostToReview },
  "cancel-schedule": { label: "Batal Jadual", action: cancelSocialPostSchedule },
  cancel: { label: "Batalkan", action: cancelSocialPost, confirmMessage: "Batalkan pos sosial ini?", tone: "danger" },
  retry: { label: "Cuba Semula", action: retrySocialPost },
};

interface AdminSocialTableProps {
  posts: AdminSocialPostRow[];
}

/**
 * Task section 14: "Show: publish attempts, next retry, external post URL
 * when published, safe failure summary, publishing/stuck indicator." One
 * consolidated column rather than five separate ones — same "one dedicated
 * control/status column" precedent as
 * src/components/admin/imports/AdminImportRunsTable.tsx's own
 * ControlCell. `lastError`/`publishErrorCode` are already
 * sanitized/safe-by-construction (src/social/publisher.ts's PublishResult
 * — never a raw provider response), so this renders them as plain text,
 * never dangerouslySetInnerHTML.
 */
function PublishingCell({ post }: { post: AdminSocialPostRow }) {
  if (post.status === "published") {
    return (
      <div>
        <p className="font-medium text-save-600">Diterbitkan</p>
        {post.externalPostUrl ? (
          <a
            href={post.externalPostUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-semibold text-brand-600 hover:underline"
          >
            Lihat pos ↗
          </a>
        ) : post.externalPostId ? (
          <p className="text-[11px] text-ink-500">ID: {post.externalPostId}</p>
        ) : null}
      </div>
    );
  }

  if (post.status === "publishing") {
    return (
      <div>
        <p className={cn("font-medium", post.isStalePublishing ? "text-red-600" : "text-brand-600")}>
          {post.isStalePublishing ? "Mungkin tersekat" : "Sedang diterbitkan"}
        </p>
        {post.publishingStartedAt ? (
          <p className="text-[11px] text-ink-500 tabular-nums">Mula: {formatDateTime(post.publishingStartedAt)}</p>
        ) : null}
      </div>
    );
  }

  if (post.status === "failed") {
    return (
      <div className="max-w-52">
        <p className="font-medium text-red-600">Percubaan {post.attemptCount}</p>
        {post.lastError ? (
          <p className="truncate text-[11px] text-ink-500" title={post.lastError}>
            {post.lastError}
          </p>
        ) : null}
        {post.publishNextAttemptAt ? (
          <p className="text-[11px] text-ink-500 tabular-nums">Cuba semula: {formatDateTime(post.publishNextAttemptAt)}</p>
        ) : (
          <p className="text-[11px] text-ink-400">Tiada cuba semula automatik</p>
        )}
      </div>
    );
  }

  return <span className="text-ink-300">—</span>;
}

/**
 * The management table. Which action buttons render per row comes from the
 * exact same getAvailableSocialActions() the server actions
 * (src/lib/admin/social/actions.ts) re-check against fresh state before
 * mutating — this is presentation only, never the actual authorization,
 * same split as src/components/admin/deals/AdminDealsTable.tsx.
 *
 * "schedule" is rendered via SocialScheduleForm (needs a datetime input,
 * not a plain confirm button) rather than through SIMPLE_ACTION_CONFIG.
 */
export function AdminSocialTable({ posts }: AdminSocialTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1500px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Produk / Deal</th>
            <th scope="col" className="py-2 pr-4 font-medium">Platform</th>
            <th scope="col" className="py-2 pr-4 font-medium">Sumber</th>
            <th scope="col" className="py-2 pr-4 font-medium">Kapsyen</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Penerbitan</th>
            <th scope="col" className="py-2 pr-4 font-medium">Jadual</th>
            <th scope="col" className="py-2 pr-4 font-medium">Dicipta</th>
            <th scope="col" className="py-2 font-medium">Tindakan</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((post) => {
            const actions = getAvailableSocialActions(post.status);
            const canSchedule = actions.includes("schedule");
            const canEditCaption = isCaptionEditable(post.status);

            return (
              <tr key={post.id} className="border-b border-line/60 align-top last:border-0">
                <td className="py-2.5 pr-4">
                  {post.productSlug ? (
                    <Link
                      href={`/products/${post.productSlug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block max-w-48 truncate font-semibold text-ink-900 hover:text-brand-600"
                    >
                      {post.productName}
                    </Link>
                  ) : (
                    <p className="max-w-48 truncate font-semibold text-ink-900">{post.productName}</p>
                  )}
                  <p className="truncate text-xs text-ink-500">
                    {post.marketplaceName} · Skor {post.dealScore.toFixed(0)}
                  </p>
                </td>

                <td className="py-2.5 pr-4 text-ink-700 capitalize">{post.platform}</td>

                <td className="py-2.5 pr-4">
                  <Badge
                    tone={GENERATION_SOURCE_TONE[post.generationSource]}
                    className={post.generationSource === "automated" ? "bg-brand-50 text-brand-700 ring-brand-200" : undefined}
                  >
                    {GENERATION_SOURCE_LABELS[post.generationSource]}
                  </Badge>
                </td>

                <td className="py-2.5 pr-4">
                  {canEditCaption ? (
                    <SocialCaptionEditor id={post.id} caption={post.caption} />
                  ) : (
                    <p className="max-w-64 whitespace-pre-wrap text-xs text-ink-700">
                      {post.caption.length > 160 ? `${post.caption.slice(0, 160)}…` : post.caption}
                    </p>
                  )}
                </td>

                <td className={cn("py-2.5 pr-4 font-medium", STATUS_TONE[post.status])}>
                  {STATUS_LABELS[post.status]}
                </td>

                <td className="py-2.5 pr-4 text-xs">
                  <PublishingCell post={post} />
                </td>

                <td className="py-2.5 pr-4 text-xs text-ink-500">
                  {canSchedule ? (
                    <SocialScheduleForm id={post.id} currentScheduledAt={post.scheduledAt} />
                  ) : post.scheduledAt ? (
                    formatDateTime(post.scheduledAt)
                  ) : (
                    "—"
                  )}
                  {post.publishedAt ? <p className="mt-1">Diterbitkan: {formatDateTime(post.publishedAt)}</p> : null}
                </td>

                <td className="py-2.5 pr-4 text-xs text-ink-500">{formatDateTime(post.createdAt)}</td>

                <td className="py-2.5">
                  <div className="flex flex-col gap-1.5">
                    {actions
                      .filter((action) => action !== "schedule")
                      .map((action) => {
                        const config = SIMPLE_ACTION_CONFIG[action];

                        if (!config) {
                          return null;
                        }

                        return (
                          <SocialActionButton
                            key={action}
                            id={post.id}
                            action={config.action}
                            label={config.label}
                            confirmMessage={config.confirmMessage}
                            tone={config.tone}
                          />
                        );
                      })}
                    {actions.length === 0 ? <span className="text-xs text-ink-400">Tiada tindakan</span> : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

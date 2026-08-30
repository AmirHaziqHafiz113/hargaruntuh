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
import { statusBadgeTone } from "@/lib/admin/status-badge";
import type { AdminSocialPostRow } from "@/lib/admin/social/types";
import { formatDateTime } from "@/lib/format";
import { getAvailableSocialActions, isCaptionEditable, type SocialAdminAction } from "@/social/lifecycle";
import type { SocialGenerationSource } from "@/social/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";

/** Task section 8: "make it clear whether a post was manually created or automatically generated." */
const GENERATION_SOURCE_LABELS: Record<SocialGenerationSource, string> = {
  manual: "Manual",
  automated: "Automated",
};

import { SocialActionButton } from "./SocialActionButton";
import { SocialCaptionEditor } from "./SocialCaptionEditor";
import { SocialScheduleForm } from "./SocialScheduleForm";

const STATUS_LABELS: Record<AdminSocialPostRow["status"], string> = {
  draft: "Draft",
  pending_review: "Pending Review",
  approved: "Approved",
  scheduled: "Scheduled",
  publishing: "Publishing",
  published: "Published",
  rejected: "Rejected",
  cancelled: "Cancelled",
  failed: "Failed",
};

const SIMPLE_ACTION_CONFIG: Partial<
  Record<SocialAdminAction, { label: string; action: typeof approveSocialPost; confirmMessage?: string; tone?: "default" | "danger" }>
> = {
  "submit-for-review": { label: "Submit for Review", action: submitSocialPostForReview },
  "return-to-draft": { label: "Return to Draft", action: returnSocialPostToDraft },
  approve: { label: "Approve", action: approveSocialPost },
  reject: { label: "Reject", action: rejectSocialPost, confirmMessage: "Reject this social post?", tone: "danger" },
  "return-to-review": { label: "Return to Review", action: returnSocialPostToReview },
  "cancel-schedule": { label: "Cancel Schedule", action: cancelSocialPostSchedule },
  cancel: { label: "Cancel", action: cancelSocialPost, confirmMessage: "Cancel this social post?", tone: "danger" },
  retry: { label: "Retry", action: retrySocialPost },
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
        <p className="font-medium text-save-600">Published</p>
        {post.externalPostUrl ? (
          <a
            href={post.externalPostUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-semibold text-brand-600 hover:underline"
          >
            View post ↗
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
        <p className={cn("font-medium", post.isStalePublishing ? "text-danger-600" : "text-brand-600")}>
          {post.isStalePublishing ? "Possibly stuck" : "Publishing"}
        </p>
        {post.publishingStartedAt ? (
          <p className="text-[11px] text-ink-500 tabular-nums">Started: {formatDateTime(post.publishingStartedAt)}</p>
        ) : null}
      </div>
    );
  }

  if (post.status === "failed") {
    return (
      <div className="max-w-52">
        <p className="font-medium text-danger-600">Attempt {post.attemptCount}</p>
        {post.lastError ? (
          <p className="truncate text-[11px] text-ink-500" title={post.lastError}>
            {post.lastError}
          </p>
        ) : null}
        {post.publishNextAttemptAt ? (
          <p className="text-[11px] text-ink-500 tabular-nums">Retry: {formatDateTime(post.publishNextAttemptAt)}</p>
        ) : (
          <p className="text-[11px] text-ink-400">No automatic retry</p>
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
 *
 * A manual post (task's own "Create Manual Post" feature) has no linked
 * deal — `productName`/`marketplaceName`/`dealScore` are all null for it
 * (src/lib/admin/social/queries.ts), shown here as "Manual Post" / "No
 * linked deal" rather than blank cells.
 */
export function AdminSocialTable({ posts }: AdminSocialTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1500px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Product / Deal</th>
            <th scope="col" className="py-2 pr-4 font-medium">Platform</th>
            <th scope="col" className="py-2 pr-4 font-medium">Source</th>
            <th scope="col" className="py-2 pr-4 font-medium">Caption</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Publishing</th>
            <th scope="col" className="py-2 pr-4 font-medium">Schedule</th>
            <th scope="col" className="py-2 pr-4 font-medium">Created</th>
            <th scope="col" className="py-2 font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((post) => {
            const actions = getAvailableSocialActions(post.status);
            const canSchedule = actions.includes("schedule");
            const canEditCaption = isCaptionEditable(post.status);

            return (
              <tr key={post.id} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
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
                    <p className="max-w-48 truncate font-semibold text-ink-900">{post.productName ?? "Manual Post"}</p>
                  )}
                  <p className="truncate text-xs text-ink-500">
                    {post.marketplaceName
                      ? `${post.marketplaceName}${post.dealScore !== null ? ` · Score ${post.dealScore.toFixed(0)}` : ""}`
                      : "No linked deal"}
                  </p>
                </td>

                <td className="py-2.5 pr-4 text-ink-700 capitalize">{post.platform}</td>

                <td className="py-2.5 pr-4">
                  <Badge tone={statusBadgeTone(post.generationSource)}>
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

                <td className="py-2.5 pr-4">
                  <Badge tone={statusBadgeTone(post.status)}>{STATUS_LABELS[post.status]}</Badge>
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
                  {post.publishedAt ? <p className="mt-1">Published: {formatDateTime(post.publishedAt)}</p> : null}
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
                    {actions.length === 0 ? <span className="text-xs text-ink-400">No actions</span> : null}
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

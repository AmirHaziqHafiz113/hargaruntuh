import Link from "next/link";

import {
  approveSocialCampaign,
  approveSocialPost,
  cancelSocialPost,
  cancelSocialPostSchedule,
  rejectSocialCampaign,
  rejectSocialPost,
  retrySocialPost,
  returnSocialPostToDraft,
  returnSocialPostToReview,
  submitSocialPostForReview,
} from "@/lib/admin/social/actions";
import { groupSocialPostsByCampaign } from "@/lib/admin/social/campaign-grouping";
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
/**
 * Task 13, section 3's campaign summary card, rendered as one header `<tr>`
 * above its member platform-delivery rows: Product/Image/Price/Savings/
 * Score/Platforms + status-per-platform, and ONE Approve/ONE Reject button
 * pair that fans out to every eligible delivery in the campaign
 * (src/lib/admin/social/actions.ts's approveSocialCampaign/
 * rejectSocialCampaign) — no separate per-platform approve/reject for a
 * grouped row (those buttons are omitted below, in the member rows
 * themselves, via `renderRow`'s own `hideApproveReject`).
 */
function CampaignHeaderRow({ campaignId, posts }: { campaignId: string; posts: AdminSocialPostRow[] }) {
  const first = posts[0];
  const savings =
    first.currentPrice !== null && first.referencePrice !== null && first.referencePrice > first.currentPrice
      ? first.referencePrice - first.currentPrice
      : null;
  const canApproveAny = posts.some((post) => getAvailableSocialActions(post.status).includes("approve"));
  const canRejectAny = posts.some((post) => {
    const actions = getAvailableSocialActions(post.status);

    return actions.includes("reject") || actions.includes("cancel");
  });

  return (
    <tr className="border-b border-line/60 bg-canvas/40 align-top">
      <td className="py-2.5 pr-4">
        {first.imageUrl ? (
          <img src={first.imageUrl} alt="" className="h-12 w-12 rounded-lg border border-line object-cover" />
        ) : (
          <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-line text-[9px] text-ink-400">
            No image
          </div>
        )}
      </td>

      <td className="py-2.5 pr-4" colSpan={2}>
        {first.productSlug ? (
          <Link
            href={`/products/${first.productSlug}`}
            target="_blank"
            rel="noopener noreferrer"
            className="block max-w-56 truncate font-semibold text-ink-900 hover:text-brand-600"
          >
            {first.productName}
          </Link>
        ) : (
          <p className="max-w-56 truncate font-semibold text-ink-900">{first.productName ?? "Campaign"}</p>
        )}
        <p className="truncate text-xs text-ink-500">
          {first.currentPrice !== null ? `RM ${first.currentPrice.toFixed(2)}` : "—"}
          {savings !== null ? ` · Save RM ${savings.toFixed(2)}` : ""}
          {first.dealScore !== null ? ` · Score ${first.dealScore.toFixed(0)}` : ""}
        </p>
        <div className="mt-1 flex flex-wrap gap-1">
          {posts.map((post) => (
            <Badge key={post.id} tone={statusBadgeTone(post.status)}>
              {post.platform}: {STATUS_LABELS[post.status]}
            </Badge>
          ))}
        </div>
      </td>

      <td className="py-2.5 pr-4 text-xs text-ink-500" colSpan={5}>
        Campaign
      </td>

      <td className="py-2.5">
        <div className="flex flex-col gap-1.5">
          {canApproveAny ? <SocialActionButton id={campaignId} action={approveSocialCampaign} label="Approve Campaign" /> : null}
          {canRejectAny ? (
            <SocialActionButton
              id={campaignId}
              action={rejectSocialCampaign}
              label="Reject Campaign"
              confirmMessage="Reject/cancel every unpublished delivery in this campaign?"
              tone="danger"
            />
          ) : null}
          {!canApproveAny && !canRejectAny ? <span className="text-xs text-ink-400">No campaign-level actions</span> : null}
        </div>
      </td>
    </tr>
  );
}

export function AdminSocialTable({ posts }: AdminSocialTableProps) {
  const groups = groupSocialPostsByCampaign(posts);

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1500px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Image</th>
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
          {groups.map((group) => (
            <SocialCampaignGroupRows key={group.campaignId ?? group.posts[0].id} group={group} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * One campaign group's rows: a CampaignHeaderRow (only when this group is a
 * REAL campaign, i.e. campaignId is non-null — a pre-campaign-model/manual
 * row with campaignId null renders with no header at all, and keeps its own
 * full per-row action set, exactly as before this task) followed by every
 * member platform-delivery row. A grouped row hides its own approve/reject
 * buttons (task section 3: "No separate X/Threads approval") — every other
 * per-row action (retry, schedule, cancel-schedule, caption edit) stays
 * fully independent per platform (task section 4).
 */
function SocialCampaignGroupRows({ group }: { group: ReturnType<typeof groupSocialPostsByCampaign>[number] }) {
  const isRealCampaign = group.campaignId !== null;

  return (
    <>
      {isRealCampaign ? <CampaignHeaderRow campaignId={group.campaignId as string} posts={group.posts} /> : null}
      {group.posts.map((post) => (
        <SocialPostRow key={post.id} post={post} hideApproveReject={isRealCampaign} />
      ))}
    </>
  );
}

function SocialPostRow({ post, hideApproveReject }: { post: AdminSocialPostRow; hideApproveReject: boolean }) {
  const actions = getAvailableSocialActions(post.status);
  const canSchedule = actions.includes("schedule");
  const canEditCaption = isCaptionEditable(post.status);

  return (
    <tr className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                <td className="py-2.5 pr-4">
                  {post.imageUrl ? (
                    <img src={post.imageUrl} alt="" className="h-12 w-12 rounded-lg border border-line object-cover" />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-line text-[9px] text-ink-400">
                      No image
                    </div>
                  )}
                </td>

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
                      .filter((action) => !hideApproveReject || (action !== "approve" && action !== "reject"))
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
                    {actions.length === 0 || (hideApproveReject && actions.every((action) => action === "approve" || action === "reject")) ? (
                      <span className="text-xs text-ink-400">No actions</span>
                    ) : null}
                  </div>
                </td>
    </tr>
  );
}

/**
 * Post-level marketing performance from REAL published posts only. A post counts as published only if status is
 * "published" AND it has a publish timestamp; drafts, queued, rejected, cancelled and failed posts produce no
 * performance. Clicks are those attributed to the post within a fixed horizon after publishing, so an older post does
 * not win by merely being older. Without impressions there is no rate: "clicks per matured published post" is the only
 * normalisation, and it is labelled as such.
 */

import { GROUPS, MYT_OFFSET_MS, POST_CLICK_HORIZON_HOURS } from "../policies/thresholds";
import type { AttributedClick, PerformanceInput, PostRow } from "../types";

const HOUR_MS = 3_600_000;

export type PostBucket = "PENDING" | "QUEUED" | "PUBLISHED" | "REJECTED" | "CANCELLED" | "FAILED" | "UNKNOWN";

export function classifyPostStatus(post: Pick<PostRow, "status" | "publishedAt">): PostBucket {
  switch (post.status) {
    case "draft":
    case "pending_review":
      return "PENDING";
    case "approved":
    case "scheduled":
    case "publishing":
      return "QUEUED";
    case "published":
      return post.publishedAt ? "PUBLISHED" : "UNKNOWN"; // "published" with no timestamp is a data-quality problem, not performance
    case "rejected":
      return "REJECTED";
    case "cancelled":
      return "CANCELLED";
    case "failed":
      return "FAILED";
    default:
      return "UNKNOWN";
  }
}

export interface PostPerformance {
  post: PostRow;
  /** Published at least POST_CLICK_HORIZON_HOURS ago, so its horizon window is complete. */
  matured: boolean;
  clicksAllTime: number;
  clicksInHorizon: number;
  /** Minutes from publish to the first attributed click; null if none. */
  minutesToFirstClick: number | null;
  /** Hours-after-publish bucket (0-based) holding the most clicks inside the horizon; null if no clicks. */
  peakHourAfterPublish: number | null;
}

export function bucketCounts(posts: readonly PostRow[]): Record<PostBucket, number> {
  const counts: Record<PostBucket, number> = { PENDING: 0, QUEUED: 0, PUBLISHED: 0, REJECTED: 0, CANCELLED: 0, FAILED: 0, UNKNOWN: 0 };

  for (const post of posts) counts[classifyPostStatus(post)] += 1;

  return counts;
}

export function postPerformance(input: Pick<PerformanceInput, "posts" | "now">, attributed: readonly AttributedClick[]): PostPerformance[] {
  const clicksByPost = new Map<string, string[]>();

  for (const entry of attributed) {
    if (!entry.post) continue;

    const list = clicksByPost.get(entry.post.id) ?? [];

    list.push(entry.click.clickedAt);
    clicksByPost.set(entry.post.id, list);
  }

  return input.posts
    .filter((post) => classifyPostStatus(post) === "PUBLISHED")
    .map((post) => {
      const publishedMs = Date.parse(post.publishedAt!);
      const after = (clicksByPost.get(post.id) ?? []).map((iso) => Date.parse(iso)).filter((t) => t >= publishedMs).sort((a, b) => a - b);
      const horizonMs = publishedMs + POST_CLICK_HORIZON_HOURS * HOUR_MS;
      const inHorizon = after.filter((t) => t <= horizonMs);
      const hourCounts = new Map<number, number>();

      for (const t of inHorizon) hourCounts.set(Math.floor((t - publishedMs) / HOUR_MS), (hourCounts.get(Math.floor((t - publishedMs) / HOUR_MS)) ?? 0) + 1);

      const peak = [...hourCounts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];

      return {
        post,
        matured: input.now.getTime() >= horizonMs,
        clicksAllTime: after.length,
        clicksInHorizon: inHorizon.length,
        minutesToFirstClick: after.length > 0 ? Math.round((after[0] - publishedMs) / 60_000) : null,
        peakHourAfterPublish: peak ? peak[0] : null,
      };
    });
}

export interface GroupPerformance {
  key: string;
  label: string;
  posts: number;
  clicks: number;
  clicksPerPost: number;
  distinctDays: number;
  distinctProducts: number;
  /** Matured posts of the group whose horizon clicks per post-share. */
  postClicks: number[];
  recentShare: number;
}

/** Groups MATURED published posts by an arbitrary key. Posts whose key is null are excluded, never lumped as "unknown". */
export function groupPosts(performances: readonly PostPerformance[], keyOf: (post: PostRow) => { key: string; label: string } | null, now: Date): GroupPerformance[] {
  const groups = new Map<string, { label: string; perfs: PostPerformance[] }>();

  for (const perf of performances) {
    if (!perf.matured) continue;

    const dim = keyOf(perf.post);

    if (!dim) continue;

    const group = groups.get(dim.key) ?? { label: dim.label, perfs: [] };

    group.perfs.push(perf);
    groups.set(dim.key, group);
  }

  const recentCutoff = now.getTime() - 14 * 24 * HOUR_MS;

  return [...groups.entries()]
    .map(([key, g]) => {
      const clicks = g.perfs.reduce((sum, perf) => sum + perf.clicksInHorizon, 0);

      return {
        key,
        label: g.label,
        posts: g.perfs.length,
        clicks,
        clicksPerPost: g.perfs.length > 0 ? Math.round((clicks / g.perfs.length) * 100) / 100 : 0,
        distinctDays: new Set(g.perfs.map((perf) => perf.post.publishedAt!.slice(0, 10))).size,
        distinctProducts: new Set(g.perfs.map((perf) => perf.post.productId ?? perf.post.dealId ?? perf.post.id)).size,
        postClicks: g.perfs.map((perf) => perf.clicksInHorizon),
        recentShare: g.perfs.filter((perf) => Date.parse(perf.post.publishedAt!) >= recentCutoff).length / g.perfs.length,
      };
    })
    .sort((a, b) => b.clicksPerPost - a.clicksPerPost || a.key.localeCompare(b.key));
}

export const MIN_POSTS_PER_GROUP = GROUPS.MIN_POSTS_PER_GROUP;

// ---- keys ---------------------------------------------------------------------------------------------------------------

export const byPlatform = (post: PostRow) => ({ key: post.platform, label: post.platform });
export const byAngle = (post: PostRow) => (post.angle ? { key: post.angle, label: post.angle } : null);
export const byVariant = (post: PostRow) => (post.variant ? { key: post.variant, label: post.variant } : null);

function mytParts(post: PostRow): { hour: number; weekday: number } {
  const d = new Date(Date.parse(post.publishedAt!) + MYT_OFFSET_MS);

  return { hour: d.getUTCHours(), weekday: d.getUTCDay() };
}

export function byDayPart(post: PostRow): { key: string; label: string } {
  const { hour } = mytParts(post);
  const part = hour < 6 ? "night (00-06 MYT)" : hour < 12 ? "morning (06-12 MYT)" : hour < 18 ? "afternoon (12-18 MYT)" : "evening (18-24 MYT)";

  return { key: `daypart:${part}`, label: part };
}

export function byWeekPart(post: PostRow): { key: string; label: string } {
  const weekend = [0, 6].includes(mytParts(post).weekday);

  return { key: `weekpart:${weekend ? "weekend" : "weekday"}`, label: weekend ? "weekend" : "weekday" };
}

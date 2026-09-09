/**
 * Pure grouping logic for the admin Social Publishing Queue table (task 13,
 * section 3: "Group rows by campaign... Product A appears once in Admin
 * even with X+Threads deliveries"). No database, no React — src/components/
 * admin/social/AdminSocialTable.tsx renders the groups this produces.
 */

import type { AdminSocialPostRow } from "./types";

export interface AdminSocialCampaignGroup {
  /** Null for a pre-campaign-model row or a manual post — such a row is its own, ungrouped, single-row "group" (campaignId null groups are never merged with each other). */
  campaignId: string | null;
  posts: AdminSocialPostRow[];
}

/**
 * Groups `posts` by `campaignId`, preserving the input's own relative
 * ordering (queries.ts already sorts/paginates — this never re-sorts). Rows
 * with a null campaignId are NEVER merged together — each becomes its own
 * one-row group, since a null campaignId means "not part of any campaign,"
 * not "part of the same untitled campaign."
 */
export function groupSocialPostsByCampaign(posts: readonly AdminSocialPostRow[]): AdminSocialCampaignGroup[] {
  const groups: AdminSocialCampaignGroup[] = [];
  const indexByCampaignId = new Map<string, number>();

  for (const post of posts) {
    if (post.campaignId === null) {
      groups.push({ campaignId: null, posts: [post] });

      continue;
    }

    const existingIndex = indexByCampaignId.get(post.campaignId);

    if (existingIndex === undefined) {
      indexByCampaignId.set(post.campaignId, groups.length);
      groups.push({ campaignId: post.campaignId, posts: [post] });
    } else {
      groups[existingIndex].posts.push(post);
    }
  }

  return groups;
}

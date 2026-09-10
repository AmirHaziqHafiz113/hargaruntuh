import Link from "next/link";

import { formatDateTime } from "@/lib/format";
import type { AdminAnalyticsSocialCampaignsResult } from "@/lib/admin/analytics/types";

interface AdminAnalyticsSocialCampaignsSectionProps {
  result: AdminAnalyticsSocialCampaignsResult;
}

/**
 * Task section 5/12: "Social Campaign Performance" — product, platform(s),
 * published date, clicks, unique clicks, for every social campaign whose
 * tracked Cheapskit link (?campaign=<campaign_id>) was actually clicked.
 * Works identically whether the campaign was published through this
 * codebase's own X/Threads provider integration or manually copied/shared
 * — see src/lib/admin/analytics/queries.ts's getAdminAnalyticsSocialCampaigns
 * doc for how that's resolved. No pagination: campaign count is naturally
 * small and bounded (one campaign per unique product per sale event —
 * src/social/sale-event.ts).
 */
export function AdminAnalyticsSocialCampaignsSection({ result }: AdminAnalyticsSocialCampaignsSectionProps) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink-900">Social Campaign Performance</h2>

      {result.status === "error" ? (
        <p className="text-sm text-ink-500">Unavailable right now.</p>
      ) : result.campaigns.length === 0 ? (
        <p className="text-sm text-ink-500">No tracked social campaign clicks in this range yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink-500">
                <th scope="col" className="py-2 pr-4 font-medium">Product</th>
                <th scope="col" className="py-2 pr-4 font-medium">Platform(s)</th>
                <th scope="col" className="py-2 pr-4 font-medium">Published</th>
                <th scope="col" className="py-2 pr-4 font-medium">Clicks</th>
                <th scope="col" className="py-2 font-medium">Unique Clicks</th>
              </tr>
            </thead>
            <tbody>
              {result.campaigns.map((campaign) => (
                <tr key={campaign.campaignId} className="border-b border-line/60 last:border-0">
                  <td className="py-1.5 pr-4">
                    {campaign.productSlug ? (
                      <Link
                        href={`/products/${campaign.productSlug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-ink-900 hover:text-brand-600"
                      >
                        {campaign.productName}
                      </Link>
                    ) : (
                      <span className="font-semibold text-ink-900">{campaign.productName}</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-4 text-ink-700 capitalize">{campaign.platforms.join(", ")}</td>
                  <td className="py-1.5 pr-4 text-xs text-ink-500">
                    {campaign.publishedAt ? formatDateTime(campaign.publishedAt) : "Not yet published"}
                  </td>
                  <td className="py-1.5 pr-4 tabular-nums text-ink-900">{campaign.clicks.toLocaleString("en-US")}</td>
                  <td className="py-1.5 tabular-nums text-ink-500">{campaign.uniqueClicks.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

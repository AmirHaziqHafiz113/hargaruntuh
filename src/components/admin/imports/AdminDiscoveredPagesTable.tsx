import type { DiscoveryMethod, DiscoveryStatus, PageType } from "@/ingestion/adapters/web-crawl/discovery/types";
import type { AdminDiscoveredPageRow } from "@/lib/admin/retailers/discovery-types";
import { formatDateTime } from "@/lib/format";

const PAGE_TYPE_LABEL: Record<PageType, string> = {
  unknown: "Unknown",
  product: "Product",
  category: "Category",
  sale: "Sale",
  sitemap: "Sitemap",
  other: "Other",
};

const DISCOVERY_METHOD_LABEL: Record<DiscoveryMethod, string> = {
  root: "Root",
  sitemap: "Sitemap",
  link: "Link",
  manual: "Manual (Add Watch URL)",
};

const DISCOVERY_STATUS_LABEL: Record<DiscoveryStatus, string> = {
  discovered: "Discovered",
  blocked: "Blocked",
  error: "Error",
};

function robotsLabel(robotsAllowed: boolean | null): string {
  if (robotsAllowed === null) {
    return "Unknown";
  }

  return robotsAllowed ? "Allowed" : "Disallowed";
}

/** "Watching" only ever applies to a page_type='sale' row — the deal watcher's own watch target definition (src/watcher/watch-page-repository.ts's loadWatchTargets). Every other page type shows a plain dash: the watcher never checks them. */
function watchingLabel(pageType: PageType): string {
  return pageType === "sale" ? "Watching" : "—";
}

interface AdminDiscoveredPagesTableProps {
  pages: AdminDiscoveredPageRow[];
}

/** Read-only inventory list — URL is rendered as plain text, never a live link (task item 12's "editing" is out of scope, and these are unverified third-party URLs, not something to invite an accidental click on from the admin panel). */
export function AdminDiscoveredPagesTable({ pages }: AdminDiscoveredPagesTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1150px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">URL</th>
            <th scope="col" className="py-2 pr-4 font-medium">Type</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Confidence</th>
            <th scope="col" className="py-2 pr-4 font-medium">Method</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Robots</th>
            <th scope="col" className="py-2 pr-4 font-medium">Watcher</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Checked</th>
            <th scope="col" className="py-2 pr-4 font-medium">Last Change</th>
            <th scope="col" className="py-2 font-medium">Last Discovered</th>
          </tr>
        </thead>
        <tbody>
          {pages.map((page) => (
            <tr key={page.id} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
              <td className="max-w-md truncate py-2.5 pr-4 text-ink-700" title={page.url}>
                {page.url}
              </td>
              <td className="py-2.5 pr-4 text-ink-700">{PAGE_TYPE_LABEL[page.pageType]}</td>
              <td className="py-2.5 pr-4 text-right tabular-nums text-ink-500">{Math.round(page.confidence * 100)}%</td>
              <td className="py-2.5 pr-4 text-ink-500">{DISCOVERY_METHOD_LABEL[page.discoveryMethod]}</td>
              <td className="py-2.5 pr-4 text-ink-500">{DISCOVERY_STATUS_LABEL[page.discoveryStatus]}</td>
              <td className="py-2.5 pr-4 text-ink-500">{robotsLabel(page.robotsAllowed)}</td>
              <td className="py-2.5 pr-4 text-ink-500">{watchingLabel(page.pageType)}</td>
              <td className="py-2.5 pr-4 text-xs tabular-nums text-ink-500">
                {page.lastCheckedAt ? formatDateTime(page.lastCheckedAt) : "—"}
              </td>
              <td className="py-2.5 pr-4 text-xs tabular-nums text-ink-500">
                {page.lastChangedAt ? formatDateTime(page.lastChangedAt) : "—"}
              </td>
              <td className="py-2.5 text-xs tabular-nums text-ink-500">{formatDateTime(page.lastDiscoveredAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

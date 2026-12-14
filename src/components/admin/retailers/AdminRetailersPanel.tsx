import { AdminCard } from "@/components/admin/ui/AdminCard";
import type { RetailerReport } from "@/retailers/report";
import type { RetailerProofState } from "@/retailers/proof";

const PROOF_CLASS: Record<RetailerProofState, string> = { PASS: "bg-green-100 text-green-800", WAITING: "bg-amber-100 text-amber-800", INSUFFICIENT_DATA: "bg-ink-100 text-ink-700", FAIL: "bg-red-100 text-red-800" };
const HEALTH_CLASS: Record<string, string> = { HEALTHY: "text-green-700", DEGRADED: "text-amber-700", FAILING: "text-red-700", IDLE: "text-ink-500", NOT_ONBOARDED: "text-ink-400" };
const rm = (value: number | null | undefined): string => (value === null || value === undefined ? "—" : `RM${value.toFixed(2)}`);
const when = (iso: string | null): string => (iso ? iso.slice(0, 16).replace("T", " ") : "—");

export function AdminRetailersPanel({ report }: { report: RetailerReport }) {
  const { coverage, comparisons, affiliate } = report;

  return (
    <div className="space-y-6">
      <AdminCard title="A. Retailer registry">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="text-xs text-ink-500">
              <tr><th className="py-1 pr-3">Retailer</th><th className="pr-3">Class</th><th className="pr-3">Acquisition</th><th className="pr-3">Enabled</th><th className="pr-3">Capabilities</th><th className="pr-3">Affiliate</th><th className="pr-3">Evidence</th><th className="pr-3">Cost / caps</th><th>Health</th></tr>
            </thead>
            <tbody>
              {report.retailers.map(({ def, health, listings }) => (
                <tr key={def.id} className="border-t border-line/60 align-top">
                  <td className="py-1.5 pr-3"><p className="font-medium">{def.displayName}</p><p className="text-xs text-ink-500">{def.kind} · {def.domain ?? "domain tbc"}{def.domainConfirmed ? "" : " (unconfirmed)"}</p></td>
                  <td className="pr-3 text-xs">{def.feasibility.replace(/_/g, " ")}</td>
                  <td className="pr-3 text-xs">discover: {def.discoveryMode ?? "—"}<br />detail: {def.detailMode ?? "—"}</td>
                  <td className="pr-3 text-xs">{def.enabled ? `yes (${def.discoveryEnabled ? "discovery" : ""}${def.discoveryEnabled && def.detailEnabled ? " + " : ""}${def.detailEnabled ? "detail" : ""})` : "no"}</td>
                  <td className="max-w-56 pr-3 text-xs text-ink-600">{def.capabilities.map((c) => c.toLowerCase().replace(/_/g, " ")).join(", ")}</td>
                  <td className="pr-3 text-xs">{def.affiliate.state.replace(/_/g, " ")}{def.affiliate.network ? ` (${def.affiliate.network})` : ""}</td>
                  <td className="pr-3 text-xs">{def.evidenceEligible ? "eligible" : "never independent"}</td>
                  <td className="pr-3 text-xs">{def.budget.costClass} · {def.budget.perRunRequests}/run · {def.budget.dailyRequests}/day</td>
                  <td className="text-xs"><span className={`font-semibold ${HEALTH_CLASS[health.state]}`}>{health.state.replace(/_/g, " ")}</span><br />{listings} active listing(s)</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-ink-500">Classifications are honest expectations — no retailer was probed. “Provider possible” means an HTML-fetch source could be onboarded and tried, not that it works.</p>
      </AdminCard>

      <AdminCard title="B. Coverage (currently valid listings, one per retailer group)">
        <p className="text-sm">
          {coverage.products} product(s) · <strong>{coverage.byRetailerCount.one}</strong> with 1 retailer · <strong>{coverage.byRetailerCount.two}</strong> with 2 · <strong>{coverage.byRetailerCount.threePlus}</strong> with 3+
          {report.truncated ? <span className="ml-2 text-xs text-amber-700">(sample truncated at the safety limit)</span> : null}
        </p>
        {coverage.categories.length > 0 ? (
          <table className="mt-2 text-sm">
            <thead className="text-xs text-ink-500"><tr><th className="pr-4 text-left">Category</th><th className="pr-4 text-right">Products</th><th className="text-right">Multi-retailer</th></tr></thead>
            <tbody>{coverage.categories.map((row) => <tr key={row.category} className="border-t border-line/50"><td className="pr-4">{row.category}</td><td className="pr-4 text-right tabular-nums">{row.products}</td><td className="text-right tabular-nums">{row.multiRetailer}</td></tr>)}</tbody>
          </table>
        ) : null}
      </AdminCard>

      <AdminCard title="C. Cross-retailer price comparison">
        {comparisons.length === 0 ? (
          <p className="text-sm text-ink-600">No product has valid listings from two or more retailers yet — a legitimate state for a single-retailer catalogue. Nothing is claimed.</p>
        ) : (
          <ul className="space-y-3">
            {comparisons.map((row) => (
              <li key={row.comparison.productId} className="rounded-lg border border-line/60 p-3 text-sm">
                <p className="font-medium">{row.title}</p>
                <p className="text-xs text-ink-600">
                  cheapest {rm(row.comparison.all.lowest)} · median {rm(row.comparison.all.median)} · highest {rm(row.comparison.all.highest)} · spread {rm(row.comparison.all.spread)} · {row.comparison.all.retailerGroups} retailer group(s) · independent evidence retailers {row.comparison.evidence.retailerCount} ({row.comparison.evidence.market.confidence})
                </p>
                <ul className="mt-1 text-xs">
                  {row.comparison.listings.map((entry) => (
                    <li key={entry.view.listingId} className={entry.priceExclusion ? "text-ink-400" : ""}>
                      {entry.view.retailerName}: {rm(entry.view.currentPrice)} · {entry.identity.toLowerCase()}{entry.view.affiliateUrlPresent ? " · monetizable" : ""}{entry.priceExclusion ? ` · excluded (${entry.priceExclusion.replace(/_/g, " ")})` : entry.evidenceExclusion ? ` · not evidence (${entry.evidenceExclusion.replace(/_/g, " ")})` : " · evidence-grade"}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs">Best price: <strong>{row.offers.BEST_PRICE ? `${row.offers.BEST_PRICE.retailerName} ${rm(row.offers.BEST_PRICE.price)}` : "—"}</strong> · best monetizable: <strong>{row.offers.BEST_MONETIZABLE ? `${row.offers.BEST_MONETIZABLE.retailerName} ${rm(row.offers.BEST_MONETIZABLE.price)}` : "none"}</strong> — {row.offers.note}</p>
                <p className="text-xs text-ink-500">Marketing statement: {row.claim.allowed ? row.claim.statement : `not allowed (${row.claim.reason})`}</p>
              </li>
            ))}
          </ul>
        )}
      </AdminCard>

      <AdminCard title="D. Provider health (last 30 days)">
        <table className="w-full min-w-[800px] text-left text-sm">
          <thead className="text-xs text-ink-500"><tr><th className="py-1 pr-3">Retailer</th><th className="pr-3">State</th><th className="pr-3">Runs</th><th className="pr-3">Success</th><th className="pr-3">Parser</th><th className="pr-3">Price</th><th className="pr-3">Identity</th><th className="pr-3">Blocked / limited</th><th className="pr-3">Last success</th><th>Last listing seen</th></tr></thead>
          <tbody>
            {report.retailers.filter(({ health }) => health.state !== "NOT_ONBOARDED").map(({ def, health }) => (
              <tr key={def.id} className="border-t border-line/60">
                <td className="py-1 pr-3">{def.displayName}</td>
                <td className={`pr-3 font-semibold ${HEALTH_CLASS[health.state]}`}>{health.state}</td>
                <td className="pr-3 tabular-nums">{health.runs}</td>
                <td className="pr-3 tabular-nums">{health.successRate === null ? "—" : `${Math.round(health.successRate * 100)}%`}</td>
                <td className="pr-3 tabular-nums">{health.parserFailures}</td>
                <td className="pr-3 tabular-nums">{health.priceFailures}</td>
                <td className="pr-3 tabular-nums">{health.identityFailures}</td>
                <td className="pr-3 tabular-nums">{health.blockedOrRateLimited}</td>
                <td className="pr-3 text-xs">{when(health.lastSuccessAt)}</td>
                <td className="text-xs">{when(health.lastListingSeenAt)}{health.freshnessHours !== null ? ` (${health.freshnessHours}h ago)` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </AdminCard>

      <AdminCard title="E. Affiliate coverage">
        <p className="text-sm">{affiliate.monetizableListings} of {affiliate.listings} active listings carry an affiliate link · {affiliate.productsWhereBestDiffers} compared product(s) where the cheapest offer is not the best monetizable one.</p>
        <ul className="mt-2 grid grid-cols-1 gap-x-6 text-xs sm:grid-cols-2">
          {affiliate.rows.map((row) => <li key={row.retailerId}>{row.displayName}: {row.state.replace(/_/g, " ").toLowerCase()} → <strong>{row.role.replace(/_/g, " ")}</strong></li>)}
        </ul>
        <p className="mt-2 text-xs text-ink-500">Affiliate availability never decides whether a retailer&apos;s price counts as independent evidence.</p>
      </AdminCard>

      <AdminCard title="F. Stage 14 proof checklist">
        <ul className="space-y-1.5 text-sm">
          {report.proof.map((row) => (
            <li key={row.label} className="flex flex-wrap items-baseline gap-x-3">
              <span className="w-64 font-medium">{row.label}</span>
              <span className={`rounded px-2 py-0.5 text-xs font-semibold ${PROOF_CLASS[row.state]}`}>{row.state.replace(/_/g, " ")}</span>
              <span className="text-xs text-ink-500">{row.detail}</span>
            </li>
          ))}
        </ul>
        {report.warnings.length > 0 ? <p className="mt-2 text-xs text-amber-700">{report.warnings.join(" ")}</p> : null}
      </AdminCard>
    </div>
  );
}

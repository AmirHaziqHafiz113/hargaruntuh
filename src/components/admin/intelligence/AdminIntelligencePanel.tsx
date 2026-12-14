import Link from "next/link";

import { AdminCard } from "@/components/admin/ui/AdminCard";
import { ProofChecklist } from "@/components/admin/ui/ProofChecklist";
import type { AdminIntelligencePageData } from "@/lib/admin/intelligence/queries";
import type { HistoryStats } from "@/intelligence/types";

const rm = (value: number | null | undefined): string => (value === null || value === undefined ? "—" : `RM${value.toFixed(2)}`);

function HistoryBlock({ title, stats }: { title: string; stats: HistoryStats | null }) {
  if (!stats) {
    return (
      <div>
        <h3 className="text-xs font-semibold text-ink-500 uppercase">{title}</h3>
        <p className="mt-1 text-sm text-ink-600">Unavailable.</p>
      </div>
    );
  }

  return (
    <div>
      <h3 className="text-xs font-semibold text-ink-500 uppercase">{title}</h3>
      <p className="mt-1 text-sm text-ink-700">
        Quality: <strong>{stats.quality}</strong> · {stats.sampleCount} observations · {stats.distinctDays} days · span {stats.spanDays}d · position {stats.position.replace(/_/g, " ")}
      </p>
      {stats.qualityReasons.length > 0 ? <p className="text-xs text-ink-500">{stats.qualityReasons.join(" ")}</p> : null}
      <table className="mt-2 text-sm tabular-nums">
        <thead className="text-xs text-ink-500">
          <tr><th className="pr-4 text-left">Window</th><th className="pr-4 text-left">Median</th><th className="pr-4 text-left">Low</th><th className="text-left">High</th></tr>
        </thead>
        <tbody>
          {([7, 30, 60, 90] as const).map((days) => (
            <tr key={days}>
              <td className="pr-4">{days}d</td>
              <td className="pr-4">{rm(stats.windows[days]?.median)}</td>
              <td className="pr-4">{rm(stats.windows[days]?.low)}</td>
              <td>{rm(stats.windows[days]?.high)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-ink-500">
        All-time observed low {rm(stats.allTimeLow)} · high {rm(stats.allTimeHigh)} · previous low {rm(stats.previousLow)} · previous price {rm(stats.previousObservedPrice)}
      </p>
    </div>
  );
}

function RejectionSummary({ rejections }: { rejections: Record<string, number> }) {
  const entries = Object.entries(rejections);

  if (entries.length === 0) return <span className="text-ink-400">—</span>;

  return <>{entries.map(([cause, count]) => `${cause} ×${count}`).join(", ")}</>;
}

function RunsTable({ runs }: { runs: NonNullable<AdminIntelligencePageData["runs"]> }) {
  if (runs.length === 0) {
    return <p className="text-sm text-ink-600">No refresh has been attempted yet. Runs that end as no_candidate / no_identity write nothing by design and appear only in logs.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-left text-sm">
        <thead className="text-xs text-ink-500">
          <tr>
            <th className="py-1 pr-3">Ran (UTC)</th>
            <th className="pr-3">Product</th>
            <th className="pr-3">Outcome</th>
            <th className="pr-3">Model code / query key</th>
            <th className="pr-3">Strategy</th>
            <th className="pr-3">Candidates ret. / checked</th>
            <th className="pr-3">Acc. / rej.</th>
            <th className="pr-3">Written</th>
            <th className="pr-3">Rejections</th>
            <th>Requests</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const d = run.diagnostics;

            return (
              <tr key={run.productId} className="border-t border-line/60 align-top">
                <td className="py-1 pr-3 whitespace-nowrap">{run.attemptedAt.slice(0, 16).replace("T", " ")}</td>
                <td className="pr-3">{d?.product || run.productName}</td>
                <td className="pr-3">{d ? d.outcome : (run.legacyLabel ?? "—")}{d ? "" : " (no run summary)"}</td>
                <td className="pr-3 text-xs">{d ? `${d.modelCode ?? "no code"} · ${d.queryKey ?? "—"}` : "—"}</td>
                <td className="pr-3 text-xs">{d ? `${d.strategy} · ${d.queries} quer${d.queries === 1 ? "y" : "ies"}` : "—"}</td>
                <td className="pr-3 tabular-nums">{d ? `${d.candidatesReturned} / ${d.candidatesChecked}` : "—"}</td>
                <td className="pr-3 tabular-nums">{d ? `${d.accepted} / ${d.rejected}` : "—"}</td>
                <td className="pr-3 tabular-nums">{d ? d.observationsWritten : run.observationCount}</td>
                <td className="pr-3 text-xs">{d ? <RejectionSummary rejections={d.rejections} /> : "—"}</td>
                <td className="tabular-nums text-xs">
                  {d ? `${d.requests ?? "?"} (invocation ${d.invocationRequests ?? "?"}) ${d.withinHardLimit === null ? "" : d.withinHardLimit ? "within limit" : "OVER LIMIT"}` : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-ink-500">One row per product (its latest refresh). Fused confidence is shown per deal below and in the inspector, computed from stored observations.</p>
    </div>
  );
}

export function AdminIntelligencePanel({ data }: { data: AdminIntelligencePageData }) {
  const { deals, health, inspection, runs, proof } = data;

  return (
    <div className="space-y-6">
      <AdminCard title="Stage 11 proof status">
        <ProofChecklist rows={proof} />
      </AdminCard>
      <AdminCard title="Recent Market Intelligence runs">{runs === null ? <p className="text-sm text-ink-600">Run history is unavailable.</p> : <RunsTable runs={runs} />}</AdminCard>
      {inspection ? (
        inspection.status === "ok" ? (
          <AdminCard title={`Inspector — ${inspection.title}`}>
            <div className="space-y-4 text-sm">
              <p className="text-ink-700">{inspection.safetySummary}</p>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div><dt className="text-xs text-ink-500">Current price</dt><dd className="font-semibold">{rm(inspection.currentPrice)}</dd></div>
                <div><dt className="text-xs text-ink-500">Seller original (weak signal)</dt><dd>{rm(inspection.sellerOriginalPrice)}</dd></div>
                <div><dt className="text-xs text-ink-500">Fused reference</dt><dd className="font-semibold">{rm(inspection.fused.referencePrice)} <span className="text-xs font-normal text-ink-500">({inspection.fused.referenceSource.replace(/_/g, " ")})</span></dd></div>
                <div><dt className="text-xs text-ink-500">Deal confidence</dt><dd className="font-semibold">{inspection.fused.dealConfidence}</dd></div>
                <div><dt className="text-xs text-ink-500">Evidence confidence</dt><dd>{inspection.fused.confidence}</dd></div>
                <div><dt className="text-xs text-ink-500">Discount vs reference</dt><dd>{inspection.fused.discountVsReferencePct === null ? "—" : `${inspection.fused.discountVsReferencePct}%`}</dd></div>
                <div><dt className="text-xs text-ink-500">Historical position</dt><dd>{inspection.fused.historicalPosition.replace(/_/g, " ")}</dd></div>
                <div><dt className="text-xs text-ink-500">Market position</dt><dd>{inspection.fused.marketPosition.replace(/_/g, " ")}</dd></div>
              </dl>

              <div className="grid gap-4 md:grid-cols-2">
                <HistoryBlock title={`Listing history${inspection.historyScope === "listing" ? " (used)" : ""}`} stats={inspection.listingHistory} />
                <HistoryBlock title={`Product-level history${inspection.historyScope === "product" ? " (used)" : ""}`} stats={inspection.productHistory} />
              </div>
              {inspection.excludedSiblings > 0 ? <p className="text-xs text-ink-500">{inspection.excludedSiblings} sibling listing(s) excluded from the product series (variant not provably the same).</p> : null}

              <div>
                <h3 className="text-xs font-semibold text-ink-500 uppercase">External observations (query key: {inspection.queryKey ?? "none — identity not confident"})</h3>
                <p className="text-xs text-ink-500">
                  Market median {rm(inspection.market.median)} · low {rm(inspection.market.low)} · {inspection.market.retailerCount} retailer(s) · {inspection.market.confidence} · official RRP {rm(inspection.market.officialRrp)}
                </p>
                {inspection.observations.length === 0 ? (
                  <p className="mt-1 text-sm text-ink-600">No stored observations.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-xs">
                      <thead className="text-ink-500"><tr><th className="pr-3">Retailer</th><th className="pr-3">Price</th><th className="pr-3">Source</th><th className="pr-3">Age</th><th className="pr-3">Identity</th><th className="pr-3">Variant</th><th className="pr-3">Quality</th><th>Verdict</th></tr></thead>
                      <tbody>
                        {inspection.observations.map((observation) => (
                          <tr key={observation.url} className="border-t border-line/60">
                            <td className="pr-3"><a className="underline" href={observation.url} rel="noreferrer noopener nofollow" target="_blank">{observation.hostname}</a></td>
                            <td className="pr-3 tabular-nums">{rm(observation.price)}</td>
                            <td className="pr-3">{observation.sourceType.replace(/_/g, " ").toLowerCase()}</td>
                            <td className="pr-3">{observation.ageDays}d</td>
                            <td className="pr-3">{observation.identityConfidence}</td>
                            <td className="pr-3">{observation.variantSafety.replace(/_/g, " ")}</td>
                            <td className="pr-3">{observation.quality ?? "—"}</td>
                            <td>{observation.verdict}{observation.reasons.length > 0 ? ` — ${observation.reasons.join(", ")}` : ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <h3 className="text-xs font-semibold text-ink-500 uppercase">Evidence used</h3>
                  <ul className="list-disc pl-5 text-ink-700">{inspection.fused.contributing.length === 0 ? <li>None qualified.</li> : inspection.fused.contributing.map((item) => <li key={item.kind}>{item.kind.replace(/_/g, " ")}: {rm(item.value)} — {item.detail}</li>)}</ul>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-ink-500 uppercase">Ignored / rejected</h3>
                  <ul className="list-disc pl-5 text-ink-700">{inspection.fused.ignored.length === 0 ? <li>Nothing.</li> : inspection.fused.ignored.map((item) => <li key={`${item.kind}-${item.reason}`}>{item.kind.replace(/_/g, " ")}: {item.reason}</li>)}</ul>
                </div>
              </div>

              {inspection.explanation.bullets.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold text-ink-500 uppercase">Explanation</h3>
                  <ul className="list-disc pl-5 text-ink-700">{inspection.explanation.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}</ul>
                  {inspection.explanation.typicalLine ? <p className="text-ink-700">{inspection.explanation.typicalLine}</p> : null}
                </div>
              ) : null}
            </div>
          </AdminCard>
        ) : (
          <AdminCard title="Inspector"><p className="text-sm text-ink-600">{inspection.status === "not_found" ? "Listing not found." : "Intelligence data is unavailable right now."}</p></AdminCard>
        )
      ) : null}

      <AdminCard title="Observation store">
        <p className="text-sm text-ink-700">
          {health.total === null ? "Observation store unavailable (migration 0033 may not be applied)." : `${health.total} stored observations · ${health.fresh ?? "—"} still fresh`}
        </p>
      </AdminCard>

      <AdminCard title="Recent deals">
        {deals === null ? (
          <p className="text-sm text-ink-600">Deals unavailable.</p>
        ) : deals.length === 0 ? (
          <p className="text-sm text-ink-600">No deals yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs text-ink-500"><tr><th className="pr-3">Product</th><th className="pr-3">Status</th><th className="pr-3">Price</th><th className="pr-3">Reference</th><th className="pr-3">Confidence</th><th className="pr-3">Safe</th><th /></tr></thead>
              <tbody>
                {deals.map((deal) => (
                  <tr key={deal.dealId} className="border-t border-line/60">
                    <td className="py-1 pr-3">{deal.title}</td>
                    <td className="pr-3">{deal.status}</td>
                    <td className="pr-3 tabular-nums">{rm(deal.currentPrice)}</td>
                    <td className="pr-3 tabular-nums">{deal.snapshot ? `${rm(deal.snapshot.referencePrice)} (${deal.snapshot.referenceSource.replace(/_/g, " ")})` : "—"}</td>
                    <td className="pr-3">{deal.snapshot?.dealConfidence ?? "no snapshot"}</td>
                    <td className="pr-3">{deal.snapshot ? (deal.snapshot.safeForAutomatedActivation ? "yes" : "no") : "—"}</td>
                    <td><Link className="underline" href={`/admin/intelligence?listing=${deal.listingId}`}>Inspect</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>
    </div>
  );
}

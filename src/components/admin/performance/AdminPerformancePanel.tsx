import { AdminCard } from "@/components/admin/ui/AdminCard";
import type { DimensionRow } from "@/performance/clicks/aggregate";
import type { GroupPerformance } from "@/performance/marketing/posts";
import { CONFIDENCE, GROUPS, POST_CLICK_HORIZON_HOURS } from "@/performance/policies/thresholds";
import type { PerformanceReport } from "@/performance/report";
import type { ConfidenceLevel, ProofState } from "@/performance/types";

const CONF_CLASS: Record<ConfidenceLevel, string> = {
  INSUFFICIENT_DATA: "bg-ink-100 text-ink-600",
  EARLY_SIGNAL: "bg-amber-100 text-amber-800",
  MODERATE_SIGNAL: "bg-blue-100 text-blue-800",
  STRONG_SIGNAL: "bg-green-100 text-green-800",
};
const PROOF_CLASS: Record<ProofState, string> = { PASS: "bg-green-100 text-green-800", WAITING: "bg-amber-100 text-amber-800", INSUFFICIENT_DATA: "bg-ink-100 text-ink-700", FAIL: "bg-red-100 text-red-800" };

const Pill = ({ text, className }: { text: string; className: string }) => <span className={`rounded px-2 py-0.5 text-xs font-semibold ${className}`}>{text}</span>;
const Conf = ({ level }: { level: ConfidenceLevel }) => <Pill text={level.replace(/_/g, " ")} className={CONF_CLASS[level]} />;
const pct = (n: number | null | undefined): string => (n === null || n === undefined ? "—" : `${n}%`);
const when = (iso: string): string => iso.slice(0, 16).replace("T", " ");

function Empty({ text }: { text: string }) {
  return <p className="text-sm text-ink-600">{text}</p>;
}

function DimensionTable({ rows, title }: { rows: DimensionRow[]; title: string }) {
  return (
    <div>
      <h3 className="text-xs font-semibold text-ink-500 uppercase">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-xs text-ink-500">No data.</p>
      ) : (
        <table className="mt-1 w-full text-sm">
          <tbody>
            {rows.slice(0, 6).map((row) => (
              <tr key={row.key} className="border-t border-line/50">
                <td className="max-w-48 truncate py-0.5 pr-2">{row.label}</td>
                <td className="text-right tabular-nums">{row.clicks}</td>
                <td className="pl-2 text-right text-xs text-ink-400 tabular-nums">{row.distinctDays}d</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function GroupTable({ rows, title, minPosts = GROUPS.MIN_POSTS_PER_GROUP }: { rows: GroupPerformance[]; title: string; minPosts?: number }) {
  return (
    <div>
      <h3 className="text-xs font-semibold text-ink-500 uppercase">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-xs text-ink-500">No matured published posts with this attribute.</p>
      ) : (
        <table className="mt-1 w-full text-sm">
          <thead className="text-xs text-ink-500">
            <tr><th className="text-left">Group</th><th className="text-right">Posts</th><th className="text-right">Clicks</th><th className="text-right">Clicks/post</th></tr>
          </thead>
          <tbody>
            {rows.slice(0, 8).map((row) => (
              <tr key={row.key} className="border-t border-line/50">
                <td className="py-0.5">{row.label}{row.posts < minPosts ? <span className="ml-1 text-xs text-ink-400">(too few posts to compare)</span> : null}</td>
                <td className="text-right tabular-nums">{row.posts}</td>
                <td className="text-right tabular-nums">{row.clicks}</td>
                <td className="text-right tabular-nums">{row.clicksPerPost}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function AdminPerformancePanel({ report }: { report: PerformanceReport }) {
  const { overview, funnel, deals, marketing, affiliate, signals, recommendations, quality } = report;
  const c = overview.clicks;
  const cmp = (comparison: typeof overview.comparison7d): string => (!comparison ? "" : comparison.sufficient ? ` (${(comparison.pctChange ?? 0) > 0 ? "+" : ""}${comparison.pctChange}% vs prior)` : " (too few clicks to compare)");

  return (
    <div className="space-y-6">
      <AdminCard title="A. Overview">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-ink-500">Clicks 7d</dt><dd className="text-lg font-semibold tabular-nums">{c.d7 ?? "—"}<span className="text-xs font-normal text-ink-500">{cmp(overview.comparison7d)}</span></dd></div>
          <div><dt className="text-xs text-ink-500">Clicks 30d</dt><dd className="text-lg font-semibold tabular-nums">{c.d30 ?? "—"}<span className="text-xs font-normal text-ink-500">{cmp(overview.comparison30d)}</span></dd></div>
          <div><dt className="text-xs text-ink-500">Clicks 90d</dt><dd className="text-lg font-semibold tabular-nums">{c.d90 ?? "—"}</dd></div>
          <div><dt className="text-xs text-ink-500">Last 24h vs usual day</dt><dd className="text-lg font-semibold tabular-nums">{overview.velocity.last24h}<span className="text-xs font-normal text-ink-500"> {overview.velocity.baselinePerDay === null ? "(no baseline)" : `(usual ${overview.velocity.baselinePerDay}/day)`}</span></dd></div>
          <div><dt className="text-xs text-ink-500">Published marketing posts</dt><dd className="text-lg font-semibold tabular-nums">{overview.publishedPosts}</dd></div>
          <div><dt className="text-xs text-ink-500">Fully / partly attributed clicks</dt><dd className="text-lg font-semibold tabular-nums">{pct(overview.attributedClickPct)}</dd></div>
          <div><dt className="text-xs text-ink-500">Active learning signals</dt><dd className="text-lg font-semibold tabular-nums">{overview.activeSignals}</dd></div>
          <div><dt className="text-xs text-ink-500">Data quality</dt><dd className="text-lg font-semibold">{overview.quality.replace(/_/g, " ")}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-ink-500">
          Post states: {Object.entries(overview.postBuckets).filter(([, n]) => n > 0).map(([k, n]) => `${k.toLowerCase()} ${n}`).join(" · ") || "none"}. Only PUBLISHED posts can show performance.
        </p>
        <p className="mt-1 text-xs text-ink-500">Not measured: {report.notMeasured.join(" ")}</p>
      </AdminCard>

      <AdminCard title="B. Funnel (30 days, only what the database can observe)">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="text-xs text-ink-500">
              <tr><th className="py-1 pr-3">Stage</th><th className="pr-3">Unit</th><th className="pr-3 text-right">Count</th><th className="pr-3 text-right">Drop-off</th><th className="pr-3 text-right">Progression</th><th>Definition / completeness</th></tr>
            </thead>
            <tbody>
              {funnel.map((stage) => (
                <tr key={stage.stage} className="border-t border-line/60 align-top">
                  <td className="py-1 pr-3 font-medium">{stage.stage.replace(/_/g, " ")}</td>
                  <td className="pr-3 text-xs">{stage.unit}</td>
                  <td className="pr-3 text-right tabular-nums">{stage.count === null ? <Pill text="UNSUPPORTED" className="bg-ink-100 text-ink-600" /> : stage.count}</td>
                  <td className="pr-3 text-right tabular-nums">{stage.dropOff ?? "—"}</td>
                  <td className="pr-3 text-right tabular-nums">{stage.progressionRate === null ? "—" : `${stage.progressionRate}%`}</td>
                  <td className="text-xs text-ink-600">{stage.definition}{stage.warning ? <span className="block text-amber-700">⚠ {stage.warning}</span> : null}{stage.comparableNote ? <span className="block text-ink-400">{stage.comparableNote}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-ink-500">There is no purchase/conversion stage: no purchase data exists. Rates appear only between stages that count the same unit and are true subsets.</p>
      </AdminCard>

      <AdminCard title="C. Deal performance (clicks)">
        {deals.top.length === 0 ? (
          <Empty text="No deal-linked clicks in the loaded window." />
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-ink-500"><tr><th className="text-left">Deal / product</th><th className="text-right">Clicks</th><th className="text-right">7d vs prior</th><th className="text-right">Days</th><th className="text-right">Attribution</th></tr></thead>
            <tbody>
              {deals.top.map((row) => (
                <tr key={row.key} className="border-t border-line/60">
                  <td className="max-w-64 truncate py-1">{row.label}</td>
                  <td className="text-right tabular-nums">{row.clicks}</td>
                  <td className="text-right text-xs tabular-nums">{row.comparison.sufficient ? `${row.comparison.recent} vs ${row.comparison.prior} (${row.comparison.direction})` : `${row.comparison.recent} vs ${row.comparison.prior} (insufficient)`}</td>
                  <td className="text-right tabular-nums">{row.distinctDays}</td>
                  <td className="text-right text-xs">{Object.entries(row.attributionQuality).map(([k, n]) => `${k} ${n}`).join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {deals.rising.length > 0 ? <p className="mt-2 text-xs text-ink-600">Rising: {deals.rising.map((row) => row.label).join(", ")}</p> : null}
        <details className="mt-2 text-xs text-ink-500"><summary className="cursor-pointer">Clicks per day (last 30 days)</summary><p className="mt-1 break-words tabular-nums">{overview.perDay.map((d) => `${d.day.slice(5)}:${d.clicks}`).join("  ")}</p></details>
      </AdminCard>

      <AdminCard title={`D. Marketing intelligence (published posts only; clicks within ${POST_CLICK_HORIZON_HOURS}h of publishing)`}>
        <p className="mb-3 text-xs text-ink-500">
          {marketing.maturedPublished} matured published post(s). Without impressions, the only normalisation is clicks per post. Groups need at least {GROUPS.MIN_POSTS_PER_GROUP} posts and the confidence thresholds below before any signal is reported.
          {marketing.timing.postsWithClicks > 0 ? ` Median time to first click: ${marketing.timing.medianMinutesToFirstClick} min; median peak: hour ${marketing.timing.medianPeakHourAfterPublish} after publishing.` : " No published post has an attributed click yet."}
        </p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <GroupTable rows={marketing.platform} title="Platform" />
          <GroupTable rows={marketing.angle} title="Angle" />
          <GroupTable rows={marketing.variant} title="Variant" />
          <GroupTable rows={marketing.dayPart} title="Time of day (MYT)" />
          <GroupTable rows={marketing.weekPart} title="Weekday vs weekend (MYT)" />
          <GroupTable rows={marketing.categoryAngle} title="Category × angle" />
          <GroupTable rows={marketing.merchantPlatform} title="Merchant × platform" />
        </div>
      </AdminCard>

      <AdminCard title="E. Affiliate intelligence — CLICK INTELLIGENCE (not revenue)">
        <p className="mb-3 text-xs text-amber-700">{affiliate.revenue.available ? "Revenue data available." : affiliate.revenue.reason}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <DimensionTable rows={affiliate.byRetailer} title="Retailer" />
          <DimensionTable rows={affiliate.byAcquisitionSource} title="Acquisition source" />
          <DimensionTable rows={affiliate.byMarketplace} title="Marketplace" />
          <DimensionTable rows={affiliate.byMerchant} title="Merchant" />
          <DimensionTable rows={affiliate.byProduct} title="Top products" />
          <DimensionTable rows={affiliate.byCategory} title="Top categories" />
          <DimensionTable rows={affiliate.byCampaign} title="Campaign" />
          <DimensionTable rows={affiliate.bySource} title="Source" />
          <DimensionTable rows={affiliate.byPlatform} title="Platform" />
          <div>
            <h3 className="text-xs font-semibold text-ink-500 uppercase">Rising / declining (7d vs prior 7d)</h3>
            <p className="mt-1 text-xs text-green-700">↑ {affiliate.rising.map((row) => row.label).join(", ") || "none with enough data"}</p>
            <p className="text-xs text-red-700">↓ {affiliate.declining.map((row) => row.label).join(", ") || "none with enough data"}</p>
          </div>
        </div>
      </AdminCard>

      <AdminCard title="F. Learning signals (observations) and recommendations">
        <p className="mb-2 text-xs text-ink-500">Confidence tiers — EARLY ≥{CONFIDENCE.EARLY.minSample} clicks/{CONFIDENCE.EARLY.minEntities} entities/{CONFIDENCE.EARLY.minDays} days; MODERATE ≥{CONFIDENCE.MODERATE.minSample}/{CONFIDENCE.MODERATE.minEntities}/{CONFIDENCE.MODERATE.minDays} and ≥{CONFIDENCE.MODERATE.minConsistency * 100}% consistency; STRONG ≥{CONFIDENCE.STRONG.minSample}/{CONFIDENCE.STRONG.minEntities}/{CONFIDENCE.STRONG.minDays}, ≥{CONFIDENCE.STRONG.minConsistency * 100}% consistency and recent data. Signals describe association, not cause.</p>
        <ul className="space-y-3">
          {signals.map((signal) => {
            const rec = recommendations.find((r) => r.id === `rec:${signal.id}`);

            return (
              <li key={signal.id} className="rounded-lg border border-line/60 p-3 text-sm">
                <p className="flex flex-wrap items-center gap-2"><strong>{signal.type.replace(/_/g, " ")}</strong><Conf level={signal.confidence} /><span className="text-xs text-ink-500">{signal.entity.label}</span></p>
                <p className="mt-1 text-ink-800">{signal.statement}</p>
                <p className="mt-1 text-xs text-ink-500">Evidence: {signal.evidence.window}; sample {signal.evidence.sampleSize}; {signal.evidence.entities} entities; {signal.evidence.distinctDays} days.</p>
                {rec ? <p className="mt-1 text-xs"><strong>Recommendation:</strong> {rec.suggestedAction} <span className="text-ink-500">(auto-apply: {String(rec.autoAllowed)})</span></p> : null}
              </li>
            );
          })}
        </ul>
      </AdminCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AdminCard title="G. Discovery feedback (read-only, for Stage 10)">
          {report.discoveryFeedback.length === 0 ? (
            <Empty text="No target or category clears the evidence thresholds. Nothing is changed in Smart Discovery." />
          ) : (
            <ul className="space-y-2 text-sm">
              {report.discoveryFeedback.map((item) => (
                <li key={`${item.target}${item.category}`}>
                  <strong>{item.target ?? item.category}</strong> <Conf level={item.confidence} /> advisory {item.scoreAdjustmentSuggestion > 0 ? "+" : ""}{item.scoreAdjustmentSuggestion} pts
                  <span className="block text-xs text-ink-500">{item.reason}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-ink-500">Advisory only. Applying it belongs to Stage 15.</p>
        </AdminCard>
        <AdminCard title="H. Marketing feedback (read-only, for Stage 12)">
          {report.marketingFeedback.length === 0 ? (
            <Empty text="No platform, angle, variant or time window clears the evidence thresholds. Nothing is changed in the Marketing Engine." />
          ) : (
            <ul className="space-y-2 text-sm">
              {report.marketingFeedback.map((item) => (
                <li key={`${item.platform}${item.angle}${item.variant}${item.category}${item.reason}`}>
                  <strong>{item.platform ?? item.angle ?? item.variant ?? item.category ?? "time window"}</strong> <Conf level={item.confidence} /> {item.suggestedAdjustment}
                  <span className="block text-xs text-ink-500">{item.reason}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-ink-500">Advisory only. Applying it belongs to Stage 15.</p>
        </AdminCard>
      </div>

      <AdminCard title="I. Data quality">
        <p className="text-sm">Readiness: <strong>{quality.status.replace(/_/g, " ")}</strong> · {quality.totalClicks} loaded clicks · attribution FULL {quality.byQuality.FULL}, PARTIAL {quality.byQuality.PARTIAL}, MINIMAL {quality.byQuality.MINIMAL}, UNATTRIBUTED {quality.byQuality.UNATTRIBUTED} · orphan campaigns {pct(quality.orphanCampaignPct)}</p>
        <ul className="mt-2 list-disc pl-5 text-xs text-ink-600">
          {Object.entries(quality.flagCounts).map(([flag, n]) => <li key={flag}>{flag.replace(/_/g, " ")}: {n}</li>)}
          <li>posts: published without timestamp {quality.posts.publishedWithoutTimestamp}, referencing a missing deal {quality.posts.postsReferencingMissingDeal}, automated without marketing metadata {quality.posts.staleMarketingMetadata}, published before created {quality.posts.publishedBeforeCreated}</li>
          <li>discovery: selections without an import run {quality.discovery.selectionsWithoutImportRun}, without listings {quality.discovery.selectionsWithoutListings}</li>
          {quality.notes.map((note) => <li key={note} className="text-amber-700">{note}</li>)}
        </ul>
      </AdminCard>

      <AdminCard title="J. System readiness (Stage 13 proof)">
        <ul className="space-y-1.5 text-sm">
          {report.proof.map((row) => (
            <li key={row.label} className="flex flex-wrap items-baseline gap-x-3">
              <span className="w-60 font-medium">{row.label}</span>
              <Pill text={row.state.replace(/_/g, " ")} className={PROOF_CLASS[row.state]} />
              <span className="text-xs text-ink-500">{row.detail}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-ink-500">Generated {when(report.generatedAt)} UTC from database reads only.</p>
      </AdminCard>
    </div>
  );
}

import Link from "next/link";

import { AdminCard } from "@/components/admin/ui/AdminCard";
import { SocialActionButton } from "@/components/admin/social/SocialActionButton";
import { SocialCaptionEditor } from "@/components/admin/social/SocialCaptionEditor";
import { SocialScheduleForm } from "@/components/admin/social/SocialScheduleForm";
import { approveSocialPost, cancelSocialPost, rejectSocialPost } from "@/lib/admin/social/actions";
import { regenerateMarketingCopyAction, runMarketingPlannerAction } from "@/lib/admin/marketing/actions";
import type { MarketingDeskData } from "@/lib/admin/marketing/queries";
import { classifyInteraction, proposeReply } from "@/marketing/engagement";
import type { MarketingPlan } from "@/marketing/types";
import { getAvailableSocialActions, isCaptionEditable } from "@/social/lifecycle";
import type { SocialPostStatus } from "@/social/types";

const when = (iso: string | null): string => (iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "—");

function ScoreBreakdown({ plan }: { plan: MarketingPlan }) {
  return (
    <details className="mt-1 text-xs text-ink-600">
      <summary className="cursor-pointer">Score {plan.score.total} — why</summary>
      <ul className="mt-1 space-y-0.5">
        {plan.score.components.map((c) => (
          <li key={c.key}>
            {c.label}: <strong>{c.points}</strong>/{c.max} <span className="text-ink-400">({c.note})</span>
          </li>
        ))}
        {plan.score.penalties.map((c) => (
          <li key={c.key} className="text-red-700">
            − {c.label}: {c.points} <span className="text-ink-400">({c.note})</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function AdminMarketingPanel({ data, replyText }: { data: MarketingDeskData; replyText: string }) {
  const { deals, queued } = data;
  const replyProposal = replyText
    ? proposeReply(
        { platform: "x", id: "preview", authorHandle: "preview", text: replyText, inReplyToPostId: null, receivedAt: new Date().toISOString() },
        deals?.find((row) => row.plan.decision === "PROMOTE")
          ? (() => {
              const row = deals!.find((entry) => entry.plan.decision === "PROMOTE")!;
              const preview = row.plan.previews.x;
              const url = preview?.text.match(/https?:\/\/\S+/)?.[0] ?? "https://cheapskit.com";

              return { productName: row.facts.productName, destinationUrl: url, claim: { currentPrice: row.facts.currentPrice, economics: row.plan.economics, rrpAvailable: false, popularSupported: false, destinationUrl: url, platform: "x" as const } };
            })()
          : null
      )
    : null;

  return (
    <div className="space-y-6">
      <AdminCard title="Publishing status">
        <p className="text-sm">
          Automated publishing is <strong>{data.publishingEnabled ? "ENABLED" : "OFF"}</strong>
          {data.publishingEnabled ? "" : " — candidates are created for review only; nothing is posted."} Minimum marketing score to promote: {data.minScore}.
        </p>
        {!data.engineColumnsAvailable ? <p className="mt-1 text-xs text-amber-700">Migration 0034 is not applied yet: queued posts show without engine metadata (angle, score, validation).</p> : null}
        <div className="mt-3 w-56">
          <SocialActionButton id="planner" action={runMarketingPlannerAction} label="Run planner now (create candidates)" confirmMessage="Create up to 3 review-ready candidates from the best eligible deals? Nothing will be published." />
        </div>
      </AdminCard>

      <AdminCard title="Deals considered (recomputed live from stored evidence)">
        {deals === null ? (
          <p className="text-sm text-ink-600">Deal data is unavailable.</p>
        ) : deals.length === 0 ? (
          <p className="text-sm text-ink-600">No active deals.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-sm">
              <thead className="text-xs text-ink-500">
                <tr>
                  <th className="py-1 pr-3">Deal</th>
                  <th className="pr-3">Decision</th>
                  <th className="pr-3">Angle / why</th>
                  <th className="pr-3">Schedule</th>
                  <th>Previews (deterministic)</th>
                </tr>
              </thead>
              <tbody>
                {deals.map(({ facts, plan }) => (
                  <tr key={facts.dealId} className="border-t border-line/60 align-top">
                    <td className="py-2 pr-3">
                      <p className="max-w-56 font-medium text-ink-900">{facts.productName}</p>
                      <p className="text-xs text-ink-500">RM{facts.currentPrice.toFixed(2)} · {facts.merchant ?? facts.marketplaceName} · {facts.category ?? "no category"}</p>
                    </td>
                    <td className="pr-3">
                      <span className={plan.decision === "PROMOTE" ? "font-semibold text-green-700" : "font-semibold text-amber-700"}>{plan.decision}</span>
                      {plan.skipReason ? <p className="max-w-56 text-xs text-ink-600">{plan.skipReason}</p> : null}
                      {plan.eligibility.blockers.length > 0 ? <p className="text-[11px] text-ink-400">{plan.eligibility.blockers.join(", ")}</p> : null}
                      <ScoreBreakdown plan={plan} />
                    </td>
                    <td className="pr-3 text-xs">
                      {plan.angle ? (
                        <>
                          <strong>{plan.angle.angle}</strong>
                          <ul className="mt-0.5 list-disc pl-4 text-ink-600">{plan.angle.evidence.map((line) => <li key={line}>{line}</li>)}</ul>
                        </>
                      ) : (
                        <span className="text-ink-400">no supported angle</span>
                      )}
                      {[...plan.eligibility.warnings, ...plan.fatigue.warnings].map((warning) => <p key={warning} className="text-amber-700">⚠ {warning}</p>)}
                      {Object.entries(plan.suppressedPlatforms).map(([platform, reason]) => <p key={platform} className="text-red-700">{platform}: {reason}</p>)}
                    </td>
                    <td className="pr-3 text-xs">
                      {(Object.entries(plan.schedule) as Array<[string, NonNullable<typeof plan.schedule.x>]>).map(([platform, decision]) => (
                        <p key={platform}>{platform}: <strong>{decision.action}</strong>{decision.action !== "SKIP" ? ` ${when(decision.at)}` : ""}<br /><span className="text-ink-500">{decision.reason}</span></p>
                      ))}
                    </td>
                    <td className="text-xs">
                      {(Object.entries(plan.previews) as Array<[string, NonNullable<typeof plan.previews.x>]>).map(([platform, preview]) => (
                        <div key={platform} className="mb-2 max-w-sm rounded border border-line/60 p-2">
                          <p className="font-semibold uppercase">{platform} · {preview.text.length} chars · {preview.validation.valid ? "claims valid" : `INVALID: ${preview.validation.violations.map((v) => v.code).join(", ")}`}</p>
                          <pre className="mt-1 whitespace-pre-wrap font-sans text-ink-800">{preview.text}</pre>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminCard>

      <AdminCard title="Queued by the engine">
        {queued === null ? (
          <p className="text-sm text-ink-600">The queue is unavailable.</p>
        ) : queued.length === 0 ? (
          <p className="text-sm text-ink-600">Nothing queued yet. Use “Run planner now” to create candidates from eligible deals.</p>
        ) : (
          <ul className="space-y-3">
            {queued.map((post) => {
              const status = post.status as SocialPostStatus;
              const actions = getAvailableSocialActions(status);

              return (
                <li key={post.id} className="rounded-lg border border-line/60 p-3 text-sm">
                  <p className="text-xs text-ink-500">
                    <strong className="uppercase text-ink-800">{post.platform}</strong> · {post.status}
                    {post.angle ? ` · ${post.angle}` : ""}
                    {post.score !== null ? ` · score ${post.score}` : ""}
                    {post.variant ? ` · ${post.variant}` : ""}
                    {post.copySource ? ` · copy: ${post.copySource === "ai" ? "AI-phrased" : "template"}` : ""}
                    {post.validationValid === null ? "" : post.validationValid ? " · claims valid" : ` · INVALID (${post.violations.join(", ")})`}
                  </p>
                  <p className="text-xs text-ink-500">
                    Suggested {when(post.suggestedAt)} · scheduled {when(post.scheduledAt)} · published {when(post.publishedAt)}
                    {post.scheduleReason ? ` · ${post.scheduleReason}` : ""}
                  </p>
                  {post.lastError ? <p className="text-xs text-red-700">Last error: {post.lastError}</p> : null}
                  <pre className="mt-1 whitespace-pre-wrap font-sans text-ink-800">{post.caption}</pre>
                  <div className="mt-2 flex flex-wrap items-start gap-2">
                    {isCaptionEditable(status) ? <div className="w-64"><SocialCaptionEditor id={post.id} caption={post.caption} /></div> : null}
                    {isCaptionEditable(status) && post.copySource ? <div className="w-40"><SocialActionButton id={post.id} action={regenerateMarketingCopyAction} label="Regenerate copy" /></div> : null}
                    {actions.includes("approve") ? <div className="w-28"><SocialActionButton id={post.id} action={approveSocialPost} label="Approve" /></div> : null}
                    {actions.includes("reject") ? <div className="w-28"><SocialActionButton id={post.id} action={rejectSocialPost} label="Reject" tone="danger" confirmMessage="Reject this post?" /></div> : null}
                    {actions.includes("cancel") ? <div className="w-28"><SocialActionButton id={post.id} action={cancelSocialPost} label="Cancel" tone="danger" confirmMessage="Cancel this post?" /></div> : null}
                    {actions.includes("schedule") ? <div className="w-48"><SocialScheduleForm id={post.id} currentScheduledAt={post.scheduledAt} /></div> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-ink-500">
          Full queue, campaigns and manual posting: <Link className="underline" href="/admin/social">Social</Link>.
        </p>
      </AdminCard>

      <AdminCard title="Reply foundation (preview only)">
        <form method="get" className="flex flex-wrap items-center gap-2 text-sm">
          <input name="reply" defaultValue={replyText} placeholder="Paste a mention/reply to classify…" className="h-9 w-96 max-w-full rounded-lg border border-line px-2" />
          <button className="h-9 rounded-lg border border-line px-3 text-xs font-semibold">Classify</button>
        </form>
        {replyText ? (
          <p className="mt-2 text-sm">
            Class: <strong>{classifyInteraction(replyText)}</strong>
            {replyProposal?.status === "proposed" ? <> · proposed reply: <em>{replyProposal.text}</em></> : replyProposal ? <> · no reply: {replyProposal.reason}</> : null}
          </p>
        ) : null}
        <p className="mt-2 text-xs text-ink-500">Autonomous public replies are disabled; nothing polls any platform. This only shows how a reply would be classified and guarded.</p>
      </AdminCard>
    </div>
  );
}

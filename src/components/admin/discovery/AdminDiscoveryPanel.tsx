import Link from "next/link";

import { AdminCard } from "@/components/admin/ui/AdminCard";
import { ProofChecklist } from "@/components/admin/ui/ProofChecklist";
import { setNextTargetAction, setTargetEnabledAction, setTargetPriorityAction } from "@/lib/admin/discovery/actions";
import type { AdminDiscoveryPageData } from "@/lib/admin/discovery/queries";

type Ok = Extract<AdminDiscoveryPageData, { status: "ok" }>;

const MODE_LABEL = { ai: "AI-selected", deterministic: "Deterministic", manual: "Manual override" } as const;

function formatWhen(iso: string | null): string {
  if (!iso) return "never";

  return new Date(iso).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function outcomeLabel(selection: Ok["history"][number]): string {
  if (selection.status === "planned") return "planned";
  if (!selection.outcome) return "consumed";

  const { outcome } = selection;

  return `${outcome.result}${outcome.kind === "operational" ? " (operational)" : ""} · listings ${outcome.persisted} · prefilter ${outcome.eligible} · activated ${outcome.activated}`;
}

export function AdminDiscoveryPanel({ data }: { data: Ok }) {
  const { planned, targets, history, cycle } = data;
  const consumed = cycle.lastConsumed;
  const run = cycle.lastRun;

  return (
    <div className="space-y-6">
      <AdminCard title="Autonomous cycle">
        <p className="text-sm">
          Status: <strong>{cycle.status}</strong>
          <span className="ml-2 text-xs text-ink-500">planned → scheduled Shopee acquisition → consumed → outcome recorded → next planned. Viewing this page never consumes or changes a plan.</span>
        </p>
        <div className="mt-3 grid grid-cols-1 gap-4 text-sm lg:grid-cols-3">
          <div>
            <h3 className="text-xs font-semibold text-ink-500 uppercase">Current plan</h3>
            {planned ? (
              <p>
                <strong>{planned.keyword}</strong> · {planned.category} · {MODE_LABEL[planned.mode]}
                {planned.strategy ? ` · ${planned.strategy}` : ""} · planned {formatWhen(planned.plannedAt)}
              </p>
            ) : (
              <p className="text-ink-600">None.</p>
            )}
          </div>
          <div>
            <h3 className="text-xs font-semibold text-ink-500 uppercase">Most recent consumed selection</h3>
            {consumed ? (
              <p>
                <strong>{consumed.keyword}</strong> · consumed {formatWhen(consumed.consumedAt)}
                <br />
                import run: {consumed.importRunId ? <Link className="underline" href={`/admin/imports/${consumed.importRunId}`}>{consumed.importRunId.slice(0, 8)}</Link> : "—"}
                <br />
                outcome: {consumed.outcome ? `${consumed.outcome.result}${consumed.outcome.kind === "operational" ? " (operational)" : ""} · listings ${consumed.outcome.persisted} · activated ${consumed.outcome.activated}` : "not recorded"}
              </p>
            ) : (
              <p className="text-ink-600">Nothing consumed yet.</p>
            )}
          </div>
          <div>
            <h3 className="text-xs font-semibold text-ink-500 uppercase">Most recent scheduled run</h3>
            {run ? (
              <p>
                {run.trigger} · {run.status} · {formatWhen(run.startedAt)}
                <br />
                keyword: {run.keywordUsed ?? "configured keyword (no planned target consumed)"}
                <br />
                received {run.received} · processed {run.processed} · activated {run.activated} · rejected {run.rejected} · deferred {run.deferred}
                <br />
                verification: {run.verificationResult ?? "—"} · request budget {run.budget ? `${run.budget.used}/${run.budget.limit}` : "—"}
              </p>
            ) : (
              <p className="text-ink-600">No scheduled run recorded.</p>
            )}
          </div>
        </div>
        <div className="mt-4 border-t border-line/60 pt-3">
          <h3 className="mb-2 text-xs font-semibold text-ink-500 uppercase">Stage 10 proof status</h3>
          <ProofChecklist rows={cycle.proof} />
        </div>
      </AdminCard>

      <AdminCard title="Next planned target">
        {planned ? (
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-ink-500">Search</dt>
              <dd className="font-semibold text-ink-900">{planned.keyword}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-500">Category</dt>
              <dd className="text-ink-900">{planned.category}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-500">Selection mode</dt>
              <dd className="text-ink-900">
                {MODE_LABEL[planned.mode]}
                {planned.strategy ? ` · ${planned.strategy}` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-500">Planned</dt>
              <dd className="text-ink-900">{formatWhen(planned.plannedAt)}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-ink-500">Why</dt>
              <dd className="text-ink-700">{planned.reason ?? "—"}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-ink-600">
            Nothing planned yet. The scheduler plans the next target shortly after a run finishes; until then a scheduled run uses the configured keyword.
          </p>
        )}
      </AdminCard>

      <AdminCard title="Targets">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="text-xs text-ink-500">
              <tr>
                <th className="py-1 pr-3">#</th>
                <th className="pr-3">Target</th>
                <th className="pr-3">Category</th>
                <th className="pr-3">Score</th>
                <th className="pr-3">Searches</th>
                <th className="pr-3">Activated</th>
                <th className="pr-3">Weak / no evidence</th>
                <th className="pr-3">Clicks</th>
                <th className="pr-3">Last searched</th>
                <th className="pr-3">Priority</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {targets.map((entry) => (
                <tr key={entry.target.id} className={entry.target.enabled ? "border-t border-line/60" : "border-t border-line/60 text-ink-400"}>
                  <td className="py-1 pr-3 tabular-nums">{entry.rank ?? "—"}</td>
                  <td className="pr-3 font-medium">{entry.target.keyword}</td>
                  <td className="pr-3">{entry.target.category}</td>
                  <td className="pr-3 tabular-nums">{entry.score.toFixed(1)}</td>
                  <td className="pr-3 tabular-nums">{entry.stats.searches}</td>
                  <td className="pr-3 tabular-nums">{entry.stats.activated}</td>
                  <td className="pr-3 tabular-nums">
                    {entry.stats.weakOrRejected} / {entry.stats.insufficientMarketEvidence}
                  </td>
                  <td className="pr-3 tabular-nums">{entry.stats.clicks}</td>
                  <td className="pr-3">{formatWhen(entry.stats.lastSearchedAt)}</td>
                  <td className="pr-3">
                    <form action={setTargetPriorityAction} className="flex items-center gap-1">
                      <input type="hidden" name="targetId" value={entry.target.id} />
                      <input name="priority" type="number" min={0} max={100} defaultValue={entry.target.priority} className="w-16 rounded border border-line px-1 py-0.5" aria-label={`Priority for ${entry.target.keyword}`} />
                      <button type="submit" className="rounded border border-line px-2 py-0.5 text-xs">Set</button>
                    </form>
                  </td>
                  <td>
                    <div className="flex gap-1">
                      <form action={setTargetEnabledAction}>
                        <input type="hidden" name="targetId" value={entry.target.id} />
                        <input type="hidden" name="enabled" value={entry.target.enabled ? "false" : "true"} />
                        <button type="submit" className="rounded border border-line px-2 py-0.5 text-xs">{entry.target.enabled ? "Disable" : "Enable"}</button>
                      </form>
                      {entry.target.enabled ? (
                        <form action={setNextTargetAction}>
                          <input type="hidden" name="targetId" value={entry.target.id} />
                          <button type="submit" className="rounded border border-line px-2 py-0.5 text-xs" title="One-time override of the next scheduled search">Search next</button>
                        </form>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminCard>

      <AdminCard title="Recent selections">
        {history.length === 0 ? (
          <p className="text-sm text-ink-600">No discovery selections yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {history.map((selection) => (
              <li key={selection.id} className="border-t border-line/60 pt-2 first:border-t-0 first:pt-0">
                <p className="font-medium text-ink-900">
                  {selection.keyword} <span className="text-xs font-normal text-ink-500">({selection.category} · {MODE_LABEL[selection.mode]})</span>
                </p>
                <p className="text-xs text-ink-500">
                  {formatWhen(selection.consumedAt ?? selection.plannedAt)} · {outcomeLabel(selection)}
                  {selection.importRunId ? (
                    <>
                      {" · "}
                      <Link className="underline" href={`/admin/imports/${selection.importRunId}`}>run</Link>
                    </>
                  ) : null}
                </p>
                {selection.reason ? <p className="text-xs text-ink-600">{selection.reason}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </AdminCard>
    </div>
  );
}

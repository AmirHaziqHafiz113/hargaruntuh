import type { ProofRow } from "@/discovery/cycle-status";

const STATE_CLASS: Record<ProofRow["state"], string> = {
  PASS: "bg-green-100 text-green-800",
  WAITING: "bg-amber-100 text-amber-800",
  UNKNOWN: "bg-ink-100 text-ink-700",
  FAIL: "bg-red-100 text-red-800",
};

/** Read-only PASS / WAITING / UNKNOWN / FAIL list; every state is derived from persisted records by the caller. */
export function ProofChecklist({ rows }: { rows: readonly ProofRow[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {rows.map((row) => (
        <li key={row.label} className="flex flex-wrap items-baseline gap-x-3">
          <span className="w-56 font-medium text-ink-900">{row.label}</span>
          <span className={`rounded px-2 py-0.5 text-xs font-semibold ${STATE_CLASS[row.state]}`}>{row.state}</span>
          <span className="text-xs text-ink-500">{row.detail}</span>
        </li>
      ))}
    </ul>
  );
}

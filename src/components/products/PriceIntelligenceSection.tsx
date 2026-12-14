import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatPrice } from "@/lib/format";
import type { PriceIntelligenceSnapshot } from "@/intelligence/snapshot";

interface PriceIntelligenceSectionProps {
  snapshot: PriceIntelligenceSnapshot | null | undefined;
}

const TONE: Record<PriceIntelligenceSnapshot["dealConfidence"], BadgeTone> = {
  VERY_HIGH: "save",
  HIGH: "save",
  MEDIUM: "warn",
  LOW: "neutral",
  INSUFFICIENT: "neutral",
};

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="font-semibold text-ink-900 tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * "Price intelligence" — renders ONLY when the deal carries a stored, deterministic snapshot whose evidence was
 * judged safe. Every figure is read from that snapshot (nothing is recomputed here, no model text is shown), a figure
 * the snapshot does not have is simply omitted, and thin history is stated rather than hidden. Insufficient or unsafe
 * evidence renders nothing at all — never an empty or hopeful-looking panel.
 */
export function PriceIntelligenceSection({ snapshot }: PriceIntelligenceSectionProps) {
  if (!snapshot || !snapshot.safeForAutomatedActivation || snapshot.referencePrice === null) {
    return null;
  }

  const { explanation } = snapshot;

  return (
    <section className="mt-8 rounded-xl border border-line bg-surface p-5" aria-labelledby="price-intelligence-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="price-intelligence-heading" className="text-lg font-bold text-ink-900">
          Price intelligence
        </h2>
        <Badge tone={TONE[snapshot.dealConfidence]}>Confidence {explanation.confidenceLabel}</Badge>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Stat label="Current price" value={formatPrice(snapshot.currentPrice)} />
        {snapshot.marketMedian !== null ? <Stat label="Typical market" value={formatPrice(snapshot.marketMedian)} /> : null}
        {snapshot.median90d !== null ? <Stat label="90-day median" value={formatPrice(snapshot.median90d)} /> : null}
        {snapshot.historicalLow90d !== null ? <Stat label="90-day low" value={formatPrice(snapshot.historicalLow90d)} /> : null}
        {snapshot.discountVsReferencePct !== null && snapshot.discountVsReferencePct > 0 ? <Stat label="Current saving" value={`${Math.round(snapshot.discountVsReferencePct)}%`} /> : null}
      </dl>

      {explanation.bullets.length > 0 ? (
        <div className="mt-4">
          <p className="text-sm font-semibold text-ink-900">Why this is a deal</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-700">
            {explanation.bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {explanation.typicalLine ? <p className="mt-3 text-sm text-ink-700">{explanation.typicalLine}</p> : null}
      {explanation.limitedDataNote ? <p className="mt-2 text-xs text-ink-500">{explanation.limitedDataNote}</p> : null}
    </section>
  );
}

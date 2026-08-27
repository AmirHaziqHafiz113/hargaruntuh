interface DealSectionFallbackProps {
  /** "empty": query succeeded, nothing qualifies yet. "error": the query itself failed. */
  tone: "empty" | "error";
  /** Already-localized copy for this tone — see dictionary.home.emptyDeals/errorDeals. */
  message: string;
}

/** Section-level fallback — never mock data, never a raw database error. */
export function DealSectionFallback({ message }: DealSectionFallbackProps) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-canvas/60 px-4 py-10 text-center">
      <p className="text-sm text-ink-500">{message}</p>
    </div>
  );
}

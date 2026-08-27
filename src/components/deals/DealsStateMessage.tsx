interface DealsStateMessageProps {
  tone: "empty" | "empty-filtered" | "error";
  /**
   * Overrides the tone's default (Malay) copy. Public pages ALWAYS pass
   * their own already-localized message (see src/i18n/messages/*) since
   * this component is also reused, unlocalized, by /admin/* — which is
   * explicitly out of this task's translation scope and keeps its
   * existing Malay copy via these defaults.
   */
  message?: string;
  /**
   * Already-localized "Clear Filters" label for the "empty-filtered" tone.
   * Defaults to the admin area's existing Malay copy — public callers
   * always override this with their own dictionary value.
   */
  clearFiltersLabel?: string;
  /** Where the clear-filters link points for the "empty-filtered" tone. Defaults to /deals; /products passes its own path so clearing filters doesn't send a product-catalog visitor to the deals page. */
  clearFiltersHref?: string;
}

const defaultCopy: Record<DealsStateMessageProps["tone"], string> = {
  empty: "Belum ada deal aktif sekarang.",
  "empty-filtered": "Tiada deal yang sepadan dengan filter ini.",
  error: "Deal tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
};

/**
 * Empty/error fallback shared by /deals, /category/[slug],
 * /marketplace/[slug], /products (all localized — always pass `message`
 * explicitly) and every /admin/* list page (unlocalized, relies on the
 * Malay defaults above). "empty-filtered" is distinct from a plain "empty"
 * because it needs a way out — the clear-filters link only makes sense
 * when a filter is the reason the list is empty, not when there simply is
 * nothing to show at all.
 */
export function DealsStateMessage({
  tone,
  message,
  clearFiltersLabel = "Kosongkan Filter",
  clearFiltersHref = "/deals",
}: DealsStateMessageProps) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-canvas/60 px-4 py-12 text-center">
      <p className="text-sm text-ink-500">{message ?? defaultCopy[tone]}</p>
      {tone === "empty-filtered" ? (
        <a
          href={clearFiltersHref}
          className="mt-3 inline-block text-sm font-semibold text-brand-600 hover:text-brand-700"
        >
          {clearFiltersLabel}
        </a>
      ) : null}
    </div>
  );
}

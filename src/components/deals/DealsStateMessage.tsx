interface DealsStateMessageProps {
  tone: "empty" | "empty-filtered" | "error";
  /** Overrides the tone's default copy — used by /category/[slug], /marketplace/[slug] and /products for context-specific wording. */
  message?: string;
  /** Where "Kosongkan Filter" points for the "empty-filtered" tone. Defaults to /deals (the original caller); /products passes its own path so clearing filters doesn't send a product-catalog visitor to the deals page. */
  clearFiltersHref?: string;
}

const copy: Record<DealsStateMessageProps["tone"], string> = {
  empty:
    "Belum ada deal aktif sekarang. HargaRuntuh sedang memantau perubahan harga.",
  "empty-filtered": "Tiada deal yang sepadan dengan filter ini.",
  error: "Deal tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
};

/**
 * Empty/error fallback shared by /deals, /category/[slug],
 * /marketplace/[slug] and /products. "empty-filtered" is distinct from a
 * plain "empty" because it needs a way out — the "Kosongkan Filter" link
 * only makes sense when a filter is the reason the list is empty, not when
 * there simply is nothing to show at all.
 */
export function DealsStateMessage({
  tone,
  message,
  clearFiltersHref = "/deals",
}: DealsStateMessageProps) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-canvas/60 px-4 py-12 text-center">
      <p className="text-sm text-ink-500">{message ?? copy[tone]}</p>
      {tone === "empty-filtered" ? (
        <a
          href={clearFiltersHref}
          className="mt-3 inline-block text-sm font-semibold text-brand-600 hover:text-brand-700"
        >
          Kosongkan Filter
        </a>
      ) : null}
    </div>
  );
}

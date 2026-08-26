interface DealsStateMessageProps {
  tone: "empty" | "empty-filtered" | "error";
  /** Overrides the tone's default copy — used by /category/[slug] and /marketplace/[slug] for context-specific wording. */
  message?: string;
}

const copy: Record<DealsStateMessageProps["tone"], string> = {
  empty:
    "Belum ada deal aktif sekarang. HargaRuntuh sedang memantau perubahan harga.",
  "empty-filtered": "Tiada deal yang sepadan dengan filter ini.",
  error: "Deal tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
};

/**
 * Empty/error fallback shared by /deals, /category/[slug] and
 * /marketplace/[slug]. "empty-filtered" is distinct from a plain "empty"
 * because it needs a way out — the "Kosongkan Filter" link only makes sense
 * when a filter is the reason the list is empty, not when there simply are
 * no active deals at all.
 */
export function DealsStateMessage({ tone, message }: DealsStateMessageProps) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-canvas/60 px-4 py-12 text-center">
      <p className="text-sm text-ink-500">{message ?? copy[tone]}</p>
      {tone === "empty-filtered" ? (
        <a
          href="/deals"
          className="mt-3 inline-block text-sm font-semibold text-brand-600 hover:text-brand-700"
        >
          Kosongkan Filter
        </a>
      ) : null}
    </div>
  );
}

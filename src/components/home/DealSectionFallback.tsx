interface DealSectionFallbackProps {
  /** "empty": query succeeded, nothing qualifies yet. "error": the query itself failed. */
  tone: "empty" | "error";
}

const copy: Record<DealSectionFallbackProps["tone"], string> = {
  empty:
    "Belum ada deal aktif sekarang. HargaRuntuh sedang memantau perubahan harga.",
  error: "Deal tidak dapat dimuatkan buat masa ini. Sila cuba lagi sebentar lagi.",
};

/** Section-level fallback — never mock data, never a raw database error. */
export function DealSectionFallback({ tone }: DealSectionFallbackProps) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-canvas/60 px-4 py-10 text-center">
      <p className="text-sm text-ink-500">{copy[tone]}</p>
    </div>
  );
}

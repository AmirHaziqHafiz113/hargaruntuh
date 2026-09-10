"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { DealImage } from "@/components/ui/DealImage";
import type { HomepageDeal } from "@/lib/deals/types";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";

interface HeroTrendingSliderProps {
  /** Already filtered/ranked by the caller (getTrendingDeals — active, <=4 days old, score-desc, UX pass section 3) — this component never re-filters or re-sorts, only displays and rotates through what it's given. */
  deals: HomepageDeal[];
  /**
   * Production bug fix: this component previously took the ENTIRE
   * `Dictionary` object as a prop ("dictionary: Dictionary"). React Server
   * Components cannot pass a function across the Server -> Client boundary
   * ("Functions cannot be passed directly to Client Components unless you
   * explicitly expose it by marking it with 'use server'") — and `Dictionary`
   * contains many formatter functions (dealCount, resultCount,
   * priceOptionsDescription, and dozens more across EVERY section, not just
   * `home`), so serializing the whole object for this one small slider
   * crashed the entire homepage render. Fixed by accepting only the exact
   * primitive strings this component actually uses, all resolved
   * SERVER-SIDE by the caller (HeroSection.tsx) before this component ever
   * receives them — `heroSliderGoToSlideLabel` is itself a formatter
   * function (`(index: number) => string`), so it CANNOT be passed either;
   * `slideLabels` is the server-precomputed array of its results, one per
   * deal, in order.
   */
  heading: string;
  previousLabel: string;
  nextLabel: string;
  /** slideLabels[i] = dictionary.home.heroSliderGoToSlideLabel(i + 1), resolved server-side — see the doc above. Same length/order as `deals`. */
  slideLabels: string[];
}

/** ~4-5s, per the task's own spec. */
const AUTOPLAY_INTERVAL_MS = 4500;

/** Pure — the next/previous slide index, wrapping around (loop continuously). Exported so the wrap-around policy is independently unit-testable without a live render. */
export function nextSlideIndex(current: number, total: number): number {
  return (current + 1) % total;
}

export function previousSlideIndex(current: number, total: number): number {
  return (current - 1 + total) % total;
}

function SlideCard({ deal }: { deal: HomepageDeal }) {
  const discount = Math.round(deal.discountPercent);
  const hasSavings = deal.referencePrice > deal.currentPrice;
  const href = deal.productSlug ? `/products/${deal.productSlug}` : null;

  const content = (
    <>
      {/* Fixed aspect-ratio box — the image area's own dimensions never
          change across a slide switch, a loading window, or a DealImage
          candidate retry (no CLS), same convention DealCard already uses. */}
      <div className="relative aspect-4/3 w-full overflow-hidden rounded-t-xl bg-canvas">
        {deal.imageUrls.length > 0 ? (
          <DealImage srcs={deal.imageUrls} alt={deal.title} className="h-full w-full object-cover" />
        ) : null}
        {discount > 0 ? (
          <span className="absolute top-2 left-2 rounded-md bg-brand-500 px-2 py-1 text-sm font-extrabold text-white tabular-nums">
            -{discount}%
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-1 p-3.5">
        <span className="text-xs font-semibold text-ink-500">{deal.marketplaceName}</span>
        <h3 className="line-clamp-2 text-sm font-semibold text-ink-900">{deal.title}</h3>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="text-lg font-extrabold tracking-tight text-ink-900 tabular-nums">
            {formatPrice(deal.currentPrice)}
          </span>
          {hasSavings ? (
            <span className="text-xs text-ink-400 line-through tabular-nums">{formatPrice(deal.referencePrice)}</span>
          ) : null}
        </div>
      </div>
    </>
  );

  // Fixed OVERALL card height too (not just the image box) — the price/
  // title block's own height must not vary slide-to-slide either, or the
  // slider's bottom edge (and the controls/pagination under it) would jump.
  const cardClassName = "flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface";

  if (!href) {
    return <div className={cardClassName}>{content}</div>;
  }

  return (
    <Link href={href} className={cn(cardClassName, "transition-shadow hover:shadow-md")}>
      {content}
    </Link>
  );
}

/**
 * Hero Trending Deal slider (UX pass, section 2) — real Cheapskit deal data
 * only, sourced from `getTrendingDeals` (the SAME already-<=4-day-filtered,
 * score-ranked pool the homepage's own Trending Deals section renders
 * further down the page — see src/app/(public)/page.tsx, which fetches
 * `trending` ONCE and passes it to both, never a second query).
 *
 * - 1 deal: a static card, no autoplay/controls/pagination — never fakes
 *   carousel behavior over a single item.
 * - 0 deals: renders nothing (the caller, HeroSection, falls back to its
 *   original single-column layout).
 * - 2+ deals: autoplays every ~4.5s, loops, pauses on hover AND on keyboard
 *   focus anywhere inside the slider, manual prev/next buttons, small
 *   pagination dots (each also a direct-jump control), and skips autoplay
 *   entirely when the visitor's OS/browser requests reduced motion — the
 *   slide can still be changed manually in that case, only the automatic
 *   timer is skipped.
 */
export function HeroTrendingSlider({ deals, heading, previousLabel, nextLabel, slideLabels }: HeroTrendingSliderProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (deals.length <= 1 || paused) {
      return;
    }

    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const timer = window.setInterval(() => {
      setIndex((current) => nextSlideIndex(current, deals.length));
    }, AUTOPLAY_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [deals.length, paused]);

  if (deals.length === 0) {
    return null;
  }

  const activeIndex = index % deals.length;
  const activeDeal = deals[activeIndex];

  if (deals.length === 1) {
    return (
      <div className="w-full max-w-sm">
        <p className="mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">
          {heading}
        </p>
        <div className="h-80">
          <SlideCard deal={activeDeal} />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="w-full max-w-sm"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <p className="mb-2 text-xs font-semibold tracking-wide text-ink-500 uppercase">
        {heading}
      </p>

      <div className="relative h-80">
        <SlideCard deal={activeDeal} />

        <button
          type="button"
          onClick={() => setIndex((current) => previousSlideIndex(current, deals.length))}
          aria-label={previousLabel}
          className="absolute top-1/2 left-2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 text-ink-700 shadow-sm ring-1 ring-line hover:bg-surface"
        >
          <span aria-hidden="true">‹</span>
        </button>

        <button
          type="button"
          onClick={() => setIndex((current) => nextSlideIndex(current, deals.length))}
          aria-label={nextLabel}
          className="absolute top-1/2 right-2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 text-ink-700 shadow-sm ring-1 ring-line hover:bg-surface"
        >
          <span aria-hidden="true">›</span>
        </button>
      </div>

      <div className="mt-3 flex items-center justify-center gap-1.5" role="tablist" aria-label={heading}>
        {deals.map((deal, slideIndex) => (
          <button
            key={deal.dealId}
            type="button"
            role="tab"
            aria-selected={slideIndex === activeIndex}
            aria-label={slideLabels[slideIndex]}
            onClick={() => setIndex(slideIndex)}
            className={cn(
              "h-2 rounded-full transition-all",
              slideIndex === activeIndex ? "w-5 bg-brand-500" : "w-2 bg-line hover:bg-ink-300"
            )}
          />
        ))}
      </div>
    </div>
  );
}

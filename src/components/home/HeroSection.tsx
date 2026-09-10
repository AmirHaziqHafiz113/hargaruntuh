import { HeroTrendingSlider } from "@/components/home/HeroTrendingSlider";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { SearchBar } from "@/components/ui/SearchBar";
import { marketplaces } from "@/config/marketplaces";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { PublicDealsResult } from "@/lib/deals/types";

interface HeroSectionProps {
  dictionary: Dictionary;
  /**
   * The SAME already-fetched `trending` result the homepage's own Trending
   * Deals section renders further down the page (src/app/(public)/page.tsx
   * fetches getTrendingDeals ONCE) — never a second query just for the
   * hero. Already restricted to active deals detected no more than 4 days
   * ago (UX pass, section 3) and ranked by score, highest first.
   */
  trending: PublicDealsResult;
}

/**
 * A compact value-proposition + search section, not a full-height marketing
 * hero — see the task's own "avoid excessive... giant hero sections"
 * requirement. Previously showed hardcoded placeholder stats ("12,400+
 * deals tracked", "24/7") that were never real data; removed entirely
 * rather than replaced with anything invented (see the task's "do not
 * invent deal statistics" requirement) — the real numbers show up a few
 * sections down as actual deal cards instead.
 *
 * UX pass, section 2: a two-column layout on desktop — hero copy on the
 * left, a real-data Trending Deal slider on the right (HeroTrendingSlider).
 * The two-column grid only renders when there's at least one eligible
 * trending deal to show; with zero, this gracefully falls back to the
 * original single-column layout rather than reserving an empty right
 * column (task: "hero should gracefully render without the slider").
 */
export function HeroSection({ dictionary, trending }: HeroSectionProps) {
  const marketplaceNames = Object.values(marketplaces)
    .filter((marketplace) => marketplace.id !== "other")
    .map((marketplace) => marketplace.label)
    .join(" · ");

  const trendingDeals = trending.status === "ok" ? trending.deals : [];
  const hasSlider = trendingDeals.length > 0;

  const heroCopy = (
    <div className="max-w-2xl">
      <p className="mb-3 inline-flex items-center rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
        {dictionary.home.heroBadge}
      </p>

      <h1 className="text-2xl font-extrabold tracking-tight text-balance text-ink-900 sm:text-4xl">
        {dictionary.home.heroTitle}{" "}
        <span className="text-brand-500">{dictionary.home.heroTitleHighlight}</span>
      </h1>

      <p className="mt-3 max-w-xl text-sm text-pretty text-ink-500 sm:text-base">
        {dictionary.home.heroSubtitle}
      </p>

      <div className="mt-5 max-w-lg">
        <SearchBar
          id="home-hero-search"
          searchLabel={dictionary.common.searchLabel}
          placeholder={dictionary.common.searchPlaceholder}
        />
      </div>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <ButtonLink href="#latest-deals" size="md">
          {dictionary.home.heroCtaPrimary}
        </ButtonLink>
        <ButtonLink href="#trending" variant="secondary" size="md">
          {dictionary.home.heroCtaSecondary}
        </ButtonLink>
      </div>

      <p className="mt-4 text-xs text-ink-400">{dictionary.home.comingSoon(marketplaceNames)}</p>
    </div>
  );

  return (
    <section className="border-b border-line bg-surface">
      <Container className="py-8 sm:py-12">
        {hasSlider ? (
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:items-center">
            {heroCopy}
            <div className="flex justify-center lg:justify-end">
              {/*
                Production bug fix: only the exact primitive strings
                HeroTrendingSlider needs cross this Server -> Client
                boundary — never the whole `dictionary` object (see
                HeroTrendingSliderProps' own doc for the full incident).
                `heroSliderGoToSlideLabel` is a formatter FUNCTION
                ((index) => string) and is resolved here, on the server,
                into a plain string array — a function value itself can
                never be passed as a prop into a "use client" component.
              */}
              <HeroTrendingSlider
                deals={trendingDeals}
                heading={dictionary.home.heroSliderHeading}
                previousLabel={dictionary.home.heroSliderPreviousLabel}
                nextLabel={dictionary.home.heroSliderNextLabel}
                slideLabels={trendingDeals.map((_, i) => dictionary.home.heroSliderGoToSlideLabel(i + 1))}
              />
            </div>
          </div>
        ) : (
          heroCopy
        )}
      </Container>
    </section>
  );
}

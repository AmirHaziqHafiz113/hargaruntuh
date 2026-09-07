import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { PublicDealsResult } from "@/lib/deals/types";

import { DealSectionFallback } from "./DealSectionFallback";

interface TrendingDealsSectionProps {
  result: PublicDealsResult;
  dictionary: Dictionary;
  locale: Locale;
}

/** Trending = active deals ordered by deal score, highest first. */
export function TrendingDealsSection({ result, dictionary, locale }: TrendingDealsSectionProps) {
  return (
    <section
      id="trending"
      aria-labelledby="trending-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="trending-heading"
          title={dictionary.home.trendingTitle}
          description={dictionary.home.trendingDescription}
          actionLabel={dictionary.home.trendingAction}
          actionHref="#latest-deals"
        />

        {result.status === "error" ? (
          <DealSectionFallback tone="error" message={dictionary.home.errorDeals} />
        ) : result.deals.length === 0 ? (
          <DealSectionFallback tone="empty" message={dictionary.home.emptyDeals(siteConfig.name)} />
        ) : (
          // Fluid auto-fit grid instead of a fixed grid-cols-N breakpoint
          // ladder: a short last row (e.g. 6 deals against a 4-wide desktop
          // row) reflows to fill the row instead of leaving visibly empty
          // trailing column-tracks. `max-w-80` on each item caps how wide a
          // card can stretch when there are only one or two deals on a very
          // wide screen. Scoped to this section only — the other homepage
          // sections keep their existing fixed grids.
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))] sm:gap-4 md:grid-cols-[repeat(auto-fit,minmax(200px,1fr))] lg:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
            {result.deals.map((deal) => (
              <li key={deal.dealId} className="flex max-w-80">
                <DealCard deal={deal} className="w-full" dictionary={dictionary} locale={locale} />
              </li>
            ))}
          </ul>
        )}
      </Container>
    </section>
  );
}

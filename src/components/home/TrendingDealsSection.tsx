import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import { HOMEPAGE_SECTION_GRID_CLASS, selectHomepageSectionDeals } from "@/lib/deals/homepage-sections";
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
          actionHref="/deals?sort=trending"
        />

        {result.status === "error" ? (
          <DealSectionFallback tone="error" message={dictionary.home.errorDeals} />
        ) : result.deals.length === 0 ? (
          <DealSectionFallback tone="empty" message={dictionary.home.emptyDeals(siteConfig.name)} />
        ) : (
          // Explicit breakpoint grid — never `auto-fit`, which produced
          // unpredictable column counts (e.g. 3 or 5) at normal laptop
          // widths instead of a reliable 4x2 (task: "homepage deal sections
          // must be 4x2 on laptop... do NOT use an auto-fit rule"). At most
          // 8 deals are ever passed in (see HomePage's own
          // getTrendingDeals(8) call and this section's own MAX_CARDS
          // slice), so 4 columns never leaves more than 2 rows.
          <ul className={HOMEPAGE_SECTION_GRID_CLASS}>
            {selectHomepageSectionDeals(result.deals).map((deal) => (
              <li key={deal.dealId} className="flex">
                <DealCard deal={deal} className="w-full" dictionary={dictionary} locale={locale} />
              </li>
            ))}
          </ul>
        )}
      </Container>
    </section>
  );
}

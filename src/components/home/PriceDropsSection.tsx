import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import { HOMEPAGE_SECTION_GRID_CLASS, selectHomepageSectionDeals } from "@/lib/deals/homepage-sections";
import type { PublicDealsResult } from "@/lib/deals/types";

import { DealSectionFallback } from "./DealSectionFallback";

interface PriceDropsSectionProps {
  result: PublicDealsResult;
  dictionary: Dictionary;
  locale: Locale;
}

/** Biggest Price Drops = active deals ordered by discount_percent, deepest first. */
export function PriceDropsSection({ result, dictionary, locale }: PriceDropsSectionProps) {
  return (
    <section
      id="price-drops"
      aria-labelledby="price-drops-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="price-drops-heading"
          title={dictionary.home.priceDropsTitle}
          description={dictionary.home.priceDropsDescription}
          actionLabel={dictionary.home.priceDropsAction}
          actionHref="/deals?sort=price-drop"
        />

        {result.status === "error" ? (
          <DealSectionFallback tone="error" message={dictionary.home.errorDeals} />
        ) : result.deals.length === 0 ? (
          <DealSectionFallback tone="empty" message={dictionary.home.emptyDeals(siteConfig.name)} />
        ) : (
          // Explicit breakpoint grid, 4-wide on laptop/desktop — task
          // section 1: "4x2 on laptop... consistent with the other
          // homepage deal-card sections" (was previously a 3-column grid
          // with no laptop-specific breakpoint at all).
          <ul className={HOMEPAGE_SECTION_GRID_CLASS}>
            {selectHomepageSectionDeals(result.deals).map((deal) => (
              <li key={deal.dealId} className="flex">
                <DealCard deal={deal} featured className="w-full" dictionary={dictionary} locale={locale} />
              </li>
            ))}
          </ul>
        )}
      </Container>
    </section>
  );
}

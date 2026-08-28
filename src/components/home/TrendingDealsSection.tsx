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
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {result.deals.map((deal) => (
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

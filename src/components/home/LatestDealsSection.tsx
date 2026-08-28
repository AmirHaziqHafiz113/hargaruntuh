import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { PublicDealsResult } from "@/lib/deals/types";

import { DealSectionFallback } from "./DealSectionFallback";

interface LatestDealsSectionProps {
  result: PublicDealsResult;
  dictionary: Dictionary;
  locale: Locale;
}

/** Latest Deals = active deals ordered by detected_at, newest first. */
export function LatestDealsSection({ result, dictionary, locale }: LatestDealsSectionProps) {
  return (
    <section
      id="latest-deals"
      aria-labelledby="latest-deals-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="latest-deals-heading"
          title={dictionary.home.latestDealsTitle}
          description={dictionary.home.latestDealsDescription}
        />

        {result.status === "error" ? (
          <DealSectionFallback tone="error" message={dictionary.home.errorDeals} />
        ) : result.deals.length === 0 ? (
          <DealSectionFallback tone="empty" message={dictionary.home.emptyDeals(siteConfig.name)} />
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {result.deals.map((deal) => (
                <li key={deal.dealId} className="flex">
                  <DealCard deal={deal} className="w-full" dictionary={dictionary} locale={locale} />
                </li>
              ))}
            </ul>

            <div className="mt-8 flex justify-center">
              <ButtonLink href="#trending" variant="secondary">
                {dictionary.home.loadMoreDeals}
              </ButtonLink>
            </div>
          </>
        )}
      </Container>
    </section>
  );
}

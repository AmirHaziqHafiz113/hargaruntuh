import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { siteConfig } from "@/config/site";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import { HOMEPAGE_SECTION_GRID_CLASS, selectHomepageSectionDeals } from "@/lib/deals/homepage-sections";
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
            <ul className={HOMEPAGE_SECTION_GRID_CLASS}>
              {selectHomepageSectionDeals(result.deals).map((deal) => (
                <li key={deal.dealId} className="flex">
                  <DealCard deal={deal} className="w-full" dictionary={dictionary} locale={locale} />
                </li>
              ))}
            </ul>

            {/* Navigates to the real, paginated newest-first catalogue view
                — never an endless in-page load, and never a homepage
                section anchor (task section 3: "must NOT load endlessly
                inside the homepage"). */}
            <div className="mt-8 flex justify-center">
              <ButtonLink href="/deals?sort=newest" variant="secondary">
                {dictionary.home.loadMoreDeals}
              </ButtonLink>
            </div>
          </>
        )}
      </Container>
    </section>
  );
}

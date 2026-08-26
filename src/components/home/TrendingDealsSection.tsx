import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import type { PublicDealsResult } from "@/lib/deals/types";

import { DealSectionFallback } from "./DealSectionFallback";

interface TrendingDealsSectionProps {
  result: PublicDealsResult;
}

/** Trending = active deals ordered by deal score, highest first. */
export function TrendingDealsSection({ result }: TrendingDealsSectionProps) {
  return (
    <section
      id="trending"
      aria-labelledby="trending-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="trending-heading"
          title="Trending Deals"
          description="Deal dengan skor tertinggi hari ini."
          actionLabel="Semua trending"
          actionHref="#latest-deals"
        />

        {result.status === "error" ? (
          <DealSectionFallback tone="error" />
        ) : result.deals.length === 0 ? (
          <DealSectionFallback tone="empty" />
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {result.deals.map((deal) => (
              <li key={deal.dealId} className="flex">
                <DealCard deal={deal} className="w-full" />
              </li>
            ))}
          </ul>
        )}
      </Container>
    </section>
  );
}

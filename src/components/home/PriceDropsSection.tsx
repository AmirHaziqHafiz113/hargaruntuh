import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import type { PublicDealsResult } from "@/lib/deals/types";

import { DealSectionFallback } from "./DealSectionFallback";

interface PriceDropsSectionProps {
  result: PublicDealsResult;
}

/** Biggest Price Drops = active deals ordered by discount_percent, deepest first. */
export function PriceDropsSection({ result }: PriceDropsSectionProps) {
  return (
    <section
      id="price-drops"
      aria-labelledby="price-drops-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="price-drops-heading"
          title="Biggest Price Drops"
          description="Potongan paling dalam berbanding harga sebelum ini."
          actionLabel="Semua price drop"
          actionHref="#latest-deals"
        />

        {result.status === "error" ? (
          <DealSectionFallback tone="error" />
        ) : result.deals.length === 0 ? (
          <DealSectionFallback tone="empty" />
        ) : (
          <ul className="grid gap-3 sm:gap-4 md:grid-cols-3">
            {result.deals.map((deal) => (
              <li key={deal.dealId} className="flex">
                <DealCard deal={deal} featured className="w-full" />
              </li>
            ))}
          </ul>
        )}
      </Container>
    </section>
  );
}

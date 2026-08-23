import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { trendingDeals } from "@/lib/mock-data";

export function TrendingDealsSection() {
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
          description="Deal yang paling ramai tengok hari ini."
          actionLabel="Semua trending"
          actionHref="#latest-deals"
        />

        <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {trendingDeals.map((deal) => (
            <li key={deal.id} className="flex">
              <DealCard deal={deal} className="w-full" />
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

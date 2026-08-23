import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { biggestPriceDrops } from "@/lib/mock-data";

export function PriceDropsSection() {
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
          description="Potongan paling dalam dalam 24 jam lepas."
          actionLabel="Semua price drop"
          actionHref="#latest-deals"
        />

        <ul className="grid gap-3 sm:gap-4 md:grid-cols-3">
          {biggestPriceDrops.map((deal) => (
            <li key={deal.id} className="flex">
              <DealCard deal={deal} featured className="w-full" />
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

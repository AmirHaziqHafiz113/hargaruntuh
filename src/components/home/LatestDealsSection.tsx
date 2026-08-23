import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { DealCard } from "@/components/ui/DealCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { latestDeals } from "@/lib/mock-data";

export function LatestDealsSection() {
  return (
    <section
      id="latest-deals"
      aria-labelledby="latest-deals-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="latest-deals-heading"
          title="Latest Deals"
          description="Baru masuk — dikemas kini sepanjang hari."
        />

        <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
          {latestDeals.map((deal) => (
            <li key={deal.id} className="flex">
              <DealCard deal={deal} className="w-full" />
            </li>
          ))}
        </ul>

        <div className="mt-8 flex justify-center">
          <ButtonLink href="#trending" variant="secondary">
            Muat lagi deal
          </ButtonLink>
        </div>
      </Container>
    </section>
  );
}

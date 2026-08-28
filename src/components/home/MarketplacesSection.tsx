import { Container } from "@/components/ui/Container";
import { MarketplaceCard } from "@/components/ui/MarketplaceCard";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { realMarketplaces } from "@/config/marketplaces";
import type { Dictionary } from "@/i18n/get-dictionary";

interface MarketplacesSectionProps {
  dictionary: Dictionary;
}

/**
 * "Browse Marketplaces" — the homepage section the task's structure
 * explicitly calls for (section 5.D) that did not exist before this
 * redesign. No deal counts here: unlike categories, no
 * getActiveDealCountsByMarketplace() query exists, and adding one would be
 * a backend change outside this task's presentation-only scope — this
 * section links straight to each marketplace's own landing page instead,
 * which already shows the real count.
 */
export function MarketplacesSection({ dictionary }: MarketplacesSectionProps) {
  return (
    <section aria-labelledby="marketplaces-heading" className="pt-12 sm:pt-16">
      <Container>
        <SectionHeading
          headingId="marketplaces-heading"
          title={dictionary.home.marketplacesTitle}
          description={dictionary.home.marketplacesDescription}
        />

        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
          {realMarketplaces.map((marketplace) => (
            <li key={marketplace.id} className="flex">
              <MarketplaceCard marketplace={marketplace} href={`/marketplace/${marketplace.id}`} />
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

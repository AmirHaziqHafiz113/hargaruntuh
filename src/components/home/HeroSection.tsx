import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { SearchBar } from "@/components/ui/SearchBar";
import { marketplaces } from "@/config/marketplaces";
import type { Dictionary } from "@/i18n/get-dictionary";

interface HeroSectionProps {
  dictionary: Dictionary;
}

/**
 * A compact value-proposition + search section, not a full-height marketing
 * hero — see the task's own "avoid excessive... giant hero sections"
 * requirement. Previously showed hardcoded placeholder stats ("12,400+
 * deals tracked", "24/7") that were never real data; removed entirely
 * rather than replaced with anything invented (see the task's "do not
 * invent deal statistics" requirement) — the real numbers show up a few
 * sections down as actual deal cards instead.
 */
export function HeroSection({ dictionary }: HeroSectionProps) {
  const marketplaceNames = Object.values(marketplaces)
    .filter((marketplace) => marketplace.id !== "other")
    .map((marketplace) => marketplace.label)
    .join(" · ");

  return (
    <section className="border-b border-line bg-surface">
      <Container className="py-8 sm:py-12">
        <div className="max-w-2xl">
          <p className="mb-3 inline-flex items-center rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
            {dictionary.home.heroBadge}
          </p>

          <h1 className="text-2xl font-extrabold tracking-tight text-balance text-ink-900 sm:text-4xl">
            {dictionary.home.heroTitle}{" "}
            <span className="text-brand-500">{dictionary.home.heroTitleHighlight}</span>
          </h1>

          <p className="mt-3 max-w-xl text-sm text-pretty text-ink-500 sm:text-base">
            {dictionary.home.heroSubtitle}
          </p>

          <div className="mt-5 max-w-lg">
            <SearchBar
              id="home-hero-search"
              searchLabel={dictionary.common.searchLabel}
              placeholder={dictionary.common.searchPlaceholder}
            />
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="#latest-deals" size="md">
              {dictionary.home.heroCtaPrimary}
            </ButtonLink>
            <ButtonLink href="#trending" variant="secondary" size="md">
              {dictionary.home.heroCtaSecondary}
            </ButtonLink>
          </div>

          <p className="mt-4 text-xs text-ink-400">{dictionary.home.comingSoon(marketplaceNames)}</p>
        </div>
      </Container>
    </section>
  );
}

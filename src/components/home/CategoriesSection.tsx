import { CategoryCard } from "@/components/ui/CategoryCard";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { categories } from "@/config/categories";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { CategoryDealCounts } from "@/lib/deals/types";

interface CategoriesSectionProps {
  /** Active-deal counts per category slug, from getActiveDealCountsByCategory. A category absent from this map has 0 active deals. */
  categoryCounts: CategoryDealCounts;
  dictionary: Dictionary;
}

export function CategoriesSection({ categoryCounts, dictionary }: CategoriesSectionProps) {
  return (
    <section
      id="categories"
      aria-labelledby="categories-heading"
      className="scroll-mt-32 pt-12 sm:pt-16"
    >
      <Container>
        <SectionHeading
          headingId="categories-heading"
          title={dictionary.home.categoriesTitle}
          description={dictionary.home.categoriesDescription}
        />

        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {categories.map((category) => (
            <li key={category.slug} className="flex">
              <CategoryCard
                category={category}
                href={`/category/${category.slug}`}
                name={dictionary.categories[category.slug]?.name ?? category.name}
                description={dictionary.categories[category.slug]?.description ?? category.description}
                dealCountLabel={dictionary.home.dealCount(categoryCounts[category.slug] ?? 0)}
              />
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}

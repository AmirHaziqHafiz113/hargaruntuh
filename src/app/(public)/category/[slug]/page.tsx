import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { DealLandingContent } from "@/components/deals/DealLandingContent";
import { LandingSortForm } from "@/components/deals/LandingSortForm";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import { parseDealFilters } from "@/lib/deals/filters";
import { getPublicDealsPage } from "@/lib/deals/public-deals";
import {
  buildOpenGraph,
  buildTwitter,
  canonicalAlternates,
  hasQueryParams,
  NOINDEX_FOLLOW,
} from "@/lib/seo/metadata";
import { selectRelatedCategories } from "@/lib/categories/related";
import { buildBreadcrumbSchema, serializeJsonLd } from "@/lib/seo/schema";
import { absoluteUrl } from "@/lib/seo/site-url";

/**
 * No explicit `revalidate`/`dynamic` export: like /deals, reading
 * `searchParams` already opts this route into per-request dynamic
 * rendering, which is correct here since sort/page/marketplace all come from
 * the URL. getDictionary() (headers()/cookies()) would opt it into dynamic
 * rendering either way.
 */

function findCategory(slug: string) {
  return categories.find((category) => category.slug === slug);
}

/**
 * Canonical always points at this category's own clean route
 * (`/category/{slug}`), regardless of any cross-filter/sort/page query
 * params — those get `noindex, follow` instead, same conservative-indexing
 * policy as /deals (see that page's own generateMetadata doc).
 */
export async function generateMetadata(
  props: PageProps<"/category/[slug]">
): Promise<Metadata> {
  const [{ slug }, searchParams] = await Promise.all([props.params, props.searchParams]);
  const category = findCategory(slug);

  // Unknown slug: no fabricated title/description for a category page that
  // doesn't exist — the page itself calls notFound() below.
  if (!category) {
    return {};
  }

  const title = `${category.name} Deals`;
  const description = `Find the latest deals and price drops for ${category.name}, detected from real prices by ${siteConfig.name}.`;
  const path = `/category/${category.slug}`;

  return {
    title,
    description,
    alternates: canonicalAlternates(path),
    openGraph: buildOpenGraph({ title, description, path }),
    twitter: buildTwitter({ title, description }),
    ...(hasQueryParams(searchParams) ? { robots: NOINDEX_FOLLOW } : {}),
  };
}

export default async function CategoryPage(props: PageProps<"/category/[slug]">) {
  const { slug } = await props.params;
  const category = findCategory(slug);

  if (!category) {
    notFound();
  }

  const rawSearchParams = await props.searchParams;
  // The route fixes the category; a `?category=` in the query string (if
  // someone hand-edited the URL) is overridden rather than honored, since the
  // path segment is the actual source of truth here.
  const filters = { ...parseDealFilters(rawSearchParams), categorySlug: category.slug };
  const [result, { dictionary, locale }] = await Promise.all([
    getPublicDealsPage(filters),
    getDictionary(),
  ]);

  const basePath = `/category/${category.slug}`;
  // dictionary.categories always has an entry for every known CategorySlug —
  // guaranteed by the Dictionary type itself (Record<CategorySlug, ...>) —
  // but the config value stays as a defensive fallback rather than a `!`.
  const localizedCategory = dictionary.categories[category.slug] ?? category;
  const relatedCategories = selectRelatedCategories(category.slug);

  const breadcrumbJsonLd = buildBreadcrumbSchema([
    { name: dictionary.productDetail.breadcrumbHome, url: absoluteUrl("/") },
    { name: localizedCategory.name, url: absoluteUrl(basePath) },
  ]);

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <script
        type="application/ld+json"
        // Safe by construction — same guarantee as the product page's own
        // JSON-LD (buildBreadcrumbSchema/serializeJsonLd never emit
        // fabricated fields or unescaped "<").
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }}
      />
      <Container>
        <div className="flex items-center gap-3">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${category.tintClass}`}>
            <CategoryIcon name={category.slug} className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <SectionHeading
              level="h1"
              title={`${localizedCategory.name} ${dictionary.categoryPage.titleSuffix}`}
              description={localizedCategory.description}
            />
          </div>
        </div>

        <LandingSortForm
          action={basePath}
          sort={filters.sort}
          dictionary={dictionary}
          crossFilter={{
            name: "marketplace",
            label: dictionary.deals.marketplace,
            value: filters.marketplaceSlug ?? "",
            options: realMarketplaces.map((marketplace) => ({
              value: marketplace.id,
              label: marketplace.label,
            })),
          }}
        />

        <div className="mt-6">
          <DealLandingContent
            result={result}
            emptyMessage={dictionary.categoryPage.emptyDeals}
            basePath={basePath}
            searchParams={rawSearchParams}
            dictionary={dictionary}
            locale={locale}
          />
        </div>

        {relatedCategories.length > 0 ? (
          <div className="mt-10 border-t border-line pt-6">
            <h2 className="mb-3 text-sm font-semibold text-ink-900">{dictionary.categoryPage.relatedCategoriesHeading}</h2>
            <div className="flex flex-wrap gap-2">
              {relatedCategories.map((related) => {
                const localizedRelated = dictionary.categories[related.slug] ?? related;

                return (
                  <Link
                    key={related.slug}
                    href={`/category/${related.slug}`}
                    className={`inline-flex items-center rounded-full px-3 py-1.5 text-xs font-semibold ${related.tintClass}`}
                  >
                    {localizedRelated.name}
                  </Link>
                );
              })}
            </div>
          </div>
        ) : null}
      </Container>
    </section>
  );
}

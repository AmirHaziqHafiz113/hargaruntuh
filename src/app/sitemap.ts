import type { MetadataRoute } from "next";

import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
import { getPublicProductSitemapEntries } from "@/lib/products/public-product";
import { absoluteUrl } from "@/lib/seo/site-url";

/**
 * Production sitemap. Included: homepage, /deals, /products, the five static
 * informational/legal pages (about, contact, terms, privacy,
 * affiliate-disclosure), every configured category/marketplace landing page,
 * and every canonical product page with a public route and a currently
 * active listing (see getPublicProductSitemapEntries's own doc for the exact
 * eligibility rule).
 *
 * Excluded, deliberately: /admin/**, /search, /go/**, dev API routes (none
 * of these are content pages), every filter/sort/page query-string variant
 * of /deals, /category/[slug], /marketplace/[slug] and /products (see
 * src/lib/seo/metadata.ts's canonical + noindex handling for those instead
 * — a sitemap should only ever list a page's OWN canonical URL), and any
 * product with no slug or no active listing (see
 * getPublicProductSitemapEntries).
 *
 * `lastModified` is omitted for the homepage/landing/category/marketplace
 * entries: none of them has one single reliable DB timestamp representing
 * "this listing page last changed" (their content is a live, continuously
 * changing query result, not a row with its own `updated_at`), and
 * fabricating "now" on every crawl would be actively misleading rather than
 * informative — Google explicitly treats an always-current lastmod as an
 * unreliable signal. Product entries DO get a real one, computed from
 * actual `products.created_at`/`listings.updated_at` values — see
 * src/lib/products/sitemap.ts.
 *
 * Bounded for the current MVP scale (SITEMAP_PRODUCT_LIMIT in
 * public-product.ts, 5000 products) — a single sitemap file is limited by
 * the Sitemaps protocol to 50,000 URLs; splitting into an index of multiple
 * sitemap files (Next's `generateSitemaps`, or nested sitemap.ts files) is
 * the documented next step if the catalog ever approaches that, but is not
 * implemented here as it would be over-engineering for today's scale.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const productEntries = await getPublicProductSitemapEntries();

  const staticEntries: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), changeFrequency: "hourly", priority: 1 },
    { url: absoluteUrl("/deals"), changeFrequency: "hourly", priority: 0.9 },
    { url: absoluteUrl("/products"), changeFrequency: "daily", priority: 0.6 },
  ];

  // Static informational/legal pages (SEO/organic-discovery readiness task,
  // section 2's own "include: static informational/legal pages") — fixed
  // content, rarely changes, low priority relative to deal/product pages.
  const legalEntries: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/about"), changeFrequency: "monthly", priority: 0.3 },
    { url: absoluteUrl("/contact"), changeFrequency: "monthly", priority: 0.3 },
    { url: absoluteUrl("/terms"), changeFrequency: "monthly", priority: 0.3 },
    { url: absoluteUrl("/privacy"), changeFrequency: "monthly", priority: 0.3 },
    { url: absoluteUrl("/affiliate-disclosure"), changeFrequency: "monthly", priority: 0.3 },
    { url: absoluteUrl("/how-it-works"), changeFrequency: "monthly", priority: 0.4 },
  ];

  const categoryEntries: MetadataRoute.Sitemap = categories.map((category) => ({
    url: absoluteUrl(`/category/${category.slug}`),
    changeFrequency: "daily",
    priority: 0.6,
  }));

  // `marketplace.id` (MarketplaceInfo, src/config/marketplaces.ts /
  // src/types/deal.ts) is a fixed slug string ("shopee", "lazada", ...) from
  // static app config — NOT the `marketplaces.id` UUID primary key in the
  // database. It is the exact same value /marketplace/[slug]/page.tsx uses
  // to build its own canonical URL (`basePath = \`/marketplace/${marketplace.id}\``),
  // so this never emits a database id. `realMarketplaces` already excludes
  // "other" (a display-only bucket with no real `marketplaces` row — see
  // that module's own doc), so every entry here is a real, public
  // marketplace with a working page.
  const marketplaceEntries: MetadataRoute.Sitemap = realMarketplaces.map((marketplace) => ({
    url: absoluteUrl(`/marketplace/${marketplace.id}`),
    changeFrequency: "daily",
    priority: 0.6,
  }));

  const productSitemapEntries: MetadataRoute.Sitemap = productEntries.map((entry) => ({
    url: absoluteUrl(`/products/${entry.slug}`),
    lastModified: entry.lastModified,
    changeFrequency: "daily",
    priority: 0.5,
  }));

  return [...staticEntries, ...legalEntries, ...categoryEntries, ...marketplaceEntries, ...productSitemapEntries];
}

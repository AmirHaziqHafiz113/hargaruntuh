import type { MetadataRoute } from "next";

import { absoluteUrl } from "@/lib/seo/site-url";

/**
 * Crawl directives only — NOT indexing directives. `/search` is
 * intentionally NOT disallowed here even though it is `noindex` (see
 * generateMetadata on src/app/(public)/search/page.tsx): blocking a
 * noindex page from being crawled would prevent a crawler from ever seeing
 * that noindex directive at all, which is a well-documented robots.txt
 * anti-pattern. The same applies to every filtered/sorted/paginated variant
 * of /deals, /category/[slug], /marketplace/[slug] and /products — those
 * stay crawlable and are kept out of the index via per-page `noindex` meta
 * tags and canonical URLs instead (see src/lib/seo/metadata.ts).
 *
 * /go/** is disallowed: it is a server-side affiliate redirect
 * (src/app/go/[listingId]/route.ts), not a content page — there is nothing
 * there for a crawler to index, and letting crawlers spend budget following
 * every listing's redirect is pure waste.
 *
 * /api/ is disallowed: every route currently under it is a development-only
 * tool (/api/dev/*, see src/app/api/dev/**) and none is meant to be crawled
 * regardless of environment.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/admin/", "/go/", "/api/"],
    },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}

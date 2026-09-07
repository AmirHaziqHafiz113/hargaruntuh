import Link from "next/link";

import { Logo } from "@/components/layout/Logo";
import { Container } from "@/components/ui/Container";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import type { Dictionary } from "@/i18n/get-dictionary";

export interface FooterLink {
  label: string;
  href: string;
}

export interface FooterGroup {
  title: string;
  items: FooterLink[];
}

/**
 * The footer's link data, pulled out of the component so its hrefs are
 * unit-testable without rendering (this repo's test suite is deliberately
 * Node-only, no React rendering — see vitest.config.mts). Every internal
 * href here must resolve to a real route; see SiteFooter.test.ts.
 *
 * Same "/#section" convention as SiteHeader — the footer renders on every
 * page, so a bare "#section" fragment would only resolve on the homepage.
 */
export function buildFooterGroups(dictionary: Dictionary): FooterGroup[] {
  return [
    {
      title: dictionary.footer.dealsGroupTitle,
      items: [
        { label: dictionary.footer.trendingDeals, href: "/#trending" },
        { label: dictionary.footer.biggestPriceDrops, href: "/#price-drops" },
        { label: dictionary.footer.latestDeals, href: "/#latest-deals" },
        { label: dictionary.footer.categoriesLink, href: "/#categories" },
      ],
    },
    {
      title: dictionary.footer.aboutGroupTitle,
      items: [
        { label: dictionary.footer.howItWorks, href: "/#how-it-works" },
        { label: dictionary.footer.aboutUs, href: "/about" },
        { label: dictionary.footer.contactUs, href: "/contact" },
      ],
    },
    {
      title: dictionary.footer.legalGroupTitle,
      items: [
        { label: dictionary.footer.termsOfUse, href: "/terms" },
        { label: dictionary.footer.privacyPolicy, href: "/privacy" },
        { label: dictionary.footer.affiliateDisclosure, href: "/affiliate-disclosure" },
      ],
    },
  ];
}

export async function SiteFooter() {
  const { dictionary } = await getDictionary();
  const footerGroups = buildFooterGroups(dictionary);

  return (
    <footer className="mt-16 border-t border-line bg-surface">
      <Container className="py-12">
        <div className="grid gap-10 md:grid-cols-4">
          <div className="md:col-span-1">
            <Logo homeLabel={dictionary.common.homeLinkLabel(siteConfig.name)} />
            <p className="mt-3 max-w-xs text-sm text-ink-500">{dictionary.footer.description}</p>
          </div>

          {footerGroups.map((group) => (
            <div key={group.title}>
              <h3 className="text-sm font-semibold text-ink-900">{group.title}</h3>
              <ul className="mt-3 space-y-2">
                {group.items.map((item) => (
                  <li key={item.label}>
                    <Link href={item.href} className="text-sm text-ink-500 hover:text-brand-600">
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-10 space-y-1.5 border-t border-line pt-6 text-xs text-ink-400">
          <p>{dictionary.footer.copyright(new Date().getFullYear(), siteConfig.name)}</p>
          <p>{dictionary.footer.priceDisclaimer}</p>
          <p>{dictionary.footer.affiliateDisclosureText}</p>
        </div>
      </Container>
    </footer>
  );
}

import type { Metadata } from "next";
import Link from "next/link";

import { StaticContentPage } from "@/components/static/StaticContentPage";
import { getDictionary } from "@/i18n/get-dictionary";
import { buildOpenGraph, buildTwitter, canonicalAlternates } from "@/lib/seo/metadata";

export async function generateMetadata(): Promise<Metadata> {
  const { dictionary } = await getDictionary();
  const { pageTitle, metaDescription } = dictionary.contact;

  return {
    title: pageTitle,
    description: metaDescription,
    alternates: canonicalAlternates("/contact"),
    openGraph: buildOpenGraph({ title: pageTitle, description: metaDescription, path: "/contact" }),
    twitter: buildTwitter({ title: pageTitle, description: metaDescription }),
  };
}

export default async function ContactPage() {
  const { dictionary } = await getDictionary();

  // No dedicated support inbox exists yet (see dictionary.contact's own
  // copy) — every link here is a real, already-implemented route rather
  // than a fabricated address or a dead button.
  const links = [
    { href: "/deals", label: dictionary.nav.deals },
    { href: "/about", label: dictionary.footer.aboutUs },
    { href: "/terms", label: dictionary.footer.termsOfUse },
    { href: "/privacy", label: dictionary.footer.privacyPolicy },
    { href: "/affiliate-disclosure", label: dictionary.footer.affiliateDisclosure },
  ];

  return (
    <StaticContentPage content={dictionary.contact}>
      <ul className="space-y-2">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="text-sm font-semibold text-brand-600 hover:text-brand-700">
              {link.label}
              <span aria-hidden="true"> &rarr;</span>
            </Link>
          </li>
        ))}
      </ul>
    </StaticContentPage>
  );
}

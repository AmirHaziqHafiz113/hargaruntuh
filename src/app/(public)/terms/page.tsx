import type { Metadata } from "next";

import { StaticContentPage } from "@/components/static/StaticContentPage";
import { getDictionary } from "@/i18n/get-dictionary";
import { buildOpenGraph, buildTwitter, canonicalAlternates } from "@/lib/seo/metadata";

export async function generateMetadata(): Promise<Metadata> {
  const { dictionary } = await getDictionary();
  const { pageTitle, metaDescription } = dictionary.terms;

  return {
    title: pageTitle,
    description: metaDescription,
    alternates: canonicalAlternates("/terms"),
    openGraph: buildOpenGraph({ title: pageTitle, description: metaDescription, path: "/terms" }),
    twitter: buildTwitter({ title: pageTitle, description: metaDescription }),
  };
}

export default async function TermsPage() {
  const { dictionary } = await getDictionary();

  return <StaticContentPage content={dictionary.terms} />;
}

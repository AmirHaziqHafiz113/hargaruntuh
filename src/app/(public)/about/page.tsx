import type { Metadata } from "next";

import { StaticContentPage } from "@/components/static/StaticContentPage";
import { getDictionary } from "@/i18n/get-dictionary";
import { buildOpenGraph, buildTwitter, canonicalAlternates } from "@/lib/seo/metadata";

export async function generateMetadata(): Promise<Metadata> {
  const { dictionary } = await getDictionary();
  const { pageTitle, metaDescription } = dictionary.about;

  return {
    title: pageTitle,
    description: metaDescription,
    alternates: canonicalAlternates("/about"),
    openGraph: buildOpenGraph({ title: pageTitle, description: metaDescription, path: "/about" }),
    twitter: buildTwitter({ title: pageTitle, description: metaDescription }),
  };
}

export default async function AboutPage() {
  const { dictionary } = await getDictionary();

  return <StaticContentPage content={dictionary.about} />;
}

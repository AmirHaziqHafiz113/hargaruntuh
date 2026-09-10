import type { Metadata } from "next";

import { StaticContentPage } from "@/components/static/StaticContentPage";
import { getDictionary } from "@/i18n/get-dictionary";
import { buildOpenGraph, buildTwitter, canonicalAlternates } from "@/lib/seo/metadata";

export async function generateMetadata(): Promise<Metadata> {
  const { dictionary } = await getDictionary();
  const { pageTitle, metaDescription } = dictionary.howItWorksPage;

  return {
    title: pageTitle,
    description: metaDescription,
    alternates: canonicalAlternates("/how-it-works"),
    openGraph: buildOpenGraph({ title: pageTitle, description: metaDescription, path: "/how-it-works" }),
    twitter: buildTwitter({ title: pageTitle, description: metaDescription }),
  };
}

/**
 * The navbar's "How It Works" link now points here (cleanup task section
 * 2) instead of the homepage's `/#how-it-works` anchor — that homepage
 * section (HowItWorksSection.tsx, a short 3-step teaser) is unchanged and
 * still exists; this page is the fuller, standalone explanation.
 */
export default async function HowItWorksPage() {
  const { dictionary } = await getDictionary();

  return <StaticContentPage content={dictionary.howItWorksPage} />;
}

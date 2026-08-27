import type { Metadata } from "next";
import { Geist } from "next/font/google";

import { siteConfig } from "@/config/site";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: `${siteConfig.name} — ${siteConfig.tagline}`,
    template: `%s — ${siteConfig.name}`,
  },
  description: siteConfig.description,
  applicationName: siteConfig.name,
  keywords: [
    "deal discovery",
    "price drop",
    "price tracker",
    "online shopping deals",
    "discount finder",
  ],
};

/**
 * True application-wide concerns only: <html>/<body>, global CSS, fonts,
 * and metadata that genuinely applies everywhere (including /admin). The
 * public site's own chrome (SiteHeader/SiteFooter) lives in
 * src/app/(public)/layout.tsx instead — /admin/* intentionally does not
 * render it.
 *
 * `lang` is a fixed "en", not the visitor's resolved locale (zh-CN/ms) —
 * a deliberate limitation, not an oversight. <html> can only be declared
 * once, in this ONE root layout shared by /admin and every (public) page,
 * and geo-based locale selection must NOT affect /admin (this task's own
 * explicit requirement). Making `lang` follow the visitor's locale here
 * would leak that public-only signal into every /admin request's <html>
 * tag too, and there is no per-route-group pathname signal available in
 * this layout to branch on without either (a) widening src/proxy.ts's
 * matcher to inject one, which the current /admin-only auth-refresh
 * middleware does not need and this task avoids risking, or (b) splitting
 * into Next's "multiple root layouts" pattern (removing this shared file
 * entirely in favor of one root layout per top-level section) — a real,
 * supported feature, but a larger structural change than this task
 * warrants. Every PUBLIC page's actual rendered TEXT is still fully
 * localized (see src/i18n/*); only this one semantic/accessibility
 * attribute does not follow it. Revisit during the dedicated SEO phase.
 */
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}

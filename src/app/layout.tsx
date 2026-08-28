import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { headers } from "next/headers";

import { siteConfig } from "@/config/site";
import { ADMIN_SECTION_VALUE, SECTION_HEADER_NAME } from "@/i18n/config";
import { getLocaleContext } from "@/i18n/get-locale-context";
import { buildOpenGraph, buildTwitter } from "@/lib/seo/metadata";
import { SITE_URL } from "@/lib/seo/site-url";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const DEFAULT_TITLE = `${siteConfig.name} — ${siteConfig.tagline}`;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: DEFAULT_TITLE,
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
  // Site-wide OpenGraph/Twitter defaults — every public page's own metadata
  // (or generateMetadata) overrides `title`/`description`/`url`/`images` for
  // its own content; /admin already sets `robots: { index: false, follow:
  // false }` (src/app/admin/(protected)/layout.tsx), so these defaults being
  // present there too is harmless boilerplate, never a crawlable surface.
  openGraph: buildOpenGraph({ title: DEFAULT_TITLE, description: siteConfig.description, path: "/" }),
  twitter: buildTwitter({ title: DEFAULT_TITLE, description: siteConfig.description }),
};

/**
 * True application-wide concerns only: <html>/<body>, global CSS, fonts,
 * and metadata that genuinely applies everywhere (including /admin). The
 * public site's own chrome (SiteHeader/SiteFooter) lives in
 * src/app/(public)/layout.tsx instead — /admin/* intentionally does not
 * render it.
 *
 * `lang` follows the visitor's resolved public locale (en/ms/zh-CN) for
 * every route EXCEPT /admin, which always renders "en" — geo-based locale
 * selection must never affect /admin (this task's own explicit
 * requirement). <html> can only be declared once, in this ONE root layout
 * shared by /admin and every (public) page, and a layout has no built-in
 * way to know the current pathname — so src/proxy.ts now stamps
 * SECTION_HEADER_NAME ("x-cheapskit-section": "admin" | "public") onto
 * every request (widened from its previous /admin-only matcher — see that
 * file's own doc for why this is cheap for public requests), and this is
 * the ONE place that reads it, specifically to keep this branch — never
 * calling getLocaleContext() (and therefore never resolving country/locale)
 * for /admin — as the single, auditable point where that separation is
 * enforced.
 *
 * Reading `headers()` here does not change anything about which
 * pages are dynamically rendered: every public page already calls
 * getDictionary()/getLocaleContext() itself (headers()/cookies()), which
 * already opts them into per-request dynamic rendering — see that module's
 * own doc. /admin is already `force-dynamic` (its own protected layout).
 * getLocaleContext() is `cache()`d, so calling it again here costs nothing
 * extra within the same request.
 *
 * The same `isAdmin` split now also decides `data-theme` — the public
 * site's dark theme (see the `[data-theme="dark"]` token overrides in
 * globals.css) is scoped to this one attribute on <html>, so /admin never
 * carries it and keeps rendering with the original light @theme values.
 * Applying it here on <html> (rather than lower, e.g. src/app/(public)/layout.tsx's
 * own wrapper) means <body>'s own `background-color: var(--color-canvas)`
 * (below) already resolves to the dark value on first paint — no
 * flash-of-light-background seam from a lower-level scope boundary.
 */
export default async function RootLayout({ children }: LayoutProps<"/">) {
  const headerList = await headers();
  const isAdmin = headerList.get(SECTION_HEADER_NAME) === ADMIN_SECTION_VALUE;
  const lang = isAdmin ? "en" : (await getLocaleContext()).locale;

  return (
    <html
      lang={lang}
      data-theme={isAdmin ? undefined : "dark"}
      className={`${geistSans.variable} h-full`}
    >
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}

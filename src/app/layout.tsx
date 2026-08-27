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
    "deal Malaysia",
    "price drop",
    "promosi online",
    "diskaun",
    "harga murah",
  ],
};

/**
 * True application-wide concerns only: <html>/<body>, global CSS, fonts,
 * and metadata that genuinely applies everywhere (including /admin). The
 * public site's own chrome (SiteHeader/SiteFooter) lives in
 * src/app/(public)/layout.tsx instead — /admin/* intentionally does not
 * render it.
 */
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ms-MY" className={`${geistSans.variable} h-full`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}

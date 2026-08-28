import Link from "next/link";

import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { Logo } from "@/components/layout/Logo";
import { Container } from "@/components/ui/Container";
import { SearchBar } from "@/components/ui/SearchBar";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";

export async function SiteHeader() {
  const { dictionary } = await getDictionary();

  // Anchor hrefs are always "/#section" (never a bare "#section") — the
  // header renders on every public page, and a bare fragment only resolves
  // when the visitor is already on the homepage. "/#section" always
  // navigates home first, then jumps to the section, from any page.
  const navItems = [
    { label: dictionary.nav.deals, href: "/deals" },
    { label: dictionary.nav.products, href: "/products" },
    { label: dictionary.nav.categories, href: "/#categories" },
    { label: dictionary.nav.trending, href: "/#trending" },
    { label: dictionary.nav.howItWorks, href: "/#how-it-works" },
  ];

  const homeLabel = dictionary.common.homeLinkLabel(siteConfig.name);

  return (
    <header className="sticky top-0 z-50 border-b border-line bg-header/95 backdrop-blur">
      <Container>
        <div className="flex h-16 items-center gap-2 sm:gap-4">
          <Logo homeLabel={homeLabel} className="shrink-0" />

          {/*
            lg, not md: this must line up with the mobile block's own
            `lg:hidden` below (and the desktop search's `lg:block`) so the
            header has exactly ONE mobile<->desktop transition, not two
            staggered ones. A `md:768px` nav here previously turned on
            before the mobile search+pill block turned off at `lg:1024px`,
            and Logo + 5 nav items + the language switcher didn't quite fit
            in that in-between 768-1023px window (a real, verified overflow
            at exactly 768px).
          */}
          <nav
            aria-label={dictionary.nav.mainNavLabel}
            className="hidden flex-1 lg:flex lg:justify-center"
          >
            <ul className="flex items-center gap-1">
              {navItems.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="rounded-lg px-3 py-2 text-sm font-medium text-ink-700 hover:bg-canvas hover:text-ink-900"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="ml-auto flex items-center gap-4">
            <LanguageSwitcher />
            <div className="hidden lg:block lg:w-80">
              <SearchBar
                id="site-search-desktop"
                searchLabel={dictionary.common.searchLabel}
                placeholder={dictionary.common.searchPlaceholder}
              />
            </div>
          </div>
        </div>

        {/* Mobile: full-width search plus a scrollable nav strip. */}
        <div className="pb-3 lg:hidden">
          <SearchBar
            id="site-search-mobile"
            searchLabel={dictionary.common.searchLabel}
            placeholder={dictionary.common.searchPlaceholder}
          />
          {/* No separate breakpoint of its own — the wrapping <div>'s `lg:hidden` above already fully governs this block, matching the desktop nav's `lg:flex`. */}
          <nav aria-label={dictionary.nav.mainNavMobileLabel}>
            <ul className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4">
              {navItems.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="inline-block rounded-full border border-line px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-700"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </Container>
    </header>
  );
}

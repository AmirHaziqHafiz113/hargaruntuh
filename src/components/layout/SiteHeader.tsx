import Link from "next/link";

import { CategoriesDesktopDropdown, CategoriesMobileDisclosure } from "@/components/layout/CategoriesNavDropdown";
import { Logo } from "@/components/layout/Logo";
import { buildCategoryNavItems } from "@/components/layout/nav-items";
import { Container } from "@/components/ui/Container";
import { SearchBar } from "@/components/ui/SearchBar";
import { categories } from "@/config/categories";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";

export async function SiteHeader() {
  const { dictionary } = await getDictionary();

  // Anchor hrefs are always "/#section" (never a bare "#section") — the
  // header renders on every public page, and a bare fragment only resolves
  // when the visitor is already on the homepage. "/#section" always
  // navigates home first, then jumps to the section, from any page.
  //
  // "Categories" is rendered separately below (CategoriesDesktopDropdown /
  // CategoriesMobileDisclosure) — it is a dropdown of the real canonical
  // categories (src/config/categories.ts), not a plain link, so it does
  // not belong in this flat list. "Trending" is deliberately removed from
  // this navbar (cleanup task) — the homepage's own Trending Deals
  // section, the trending ranking, and /deals?sort=trending all remain
  // fully functional; only the navbar link was removed. "How It Works" now
  // points at its own page (/how-it-works) instead of a homepage anchor.
  const navItems = [
    { label: dictionary.nav.deals, href: "/deals" },
    { label: dictionary.nav.products, href: "/products" },
    { label: dictionary.nav.howItWorks, href: "/how-it-works" },
  ];

  const categoryNavItems = buildCategoryNavItems(categories, dictionary.categories);

  const homeLabel = dictionary.common.homeLinkLabel(siteConfig.name);

  return (
    <header className="sticky top-0 z-50 border-b border-line bg-header/95 backdrop-blur">
      <Container>
        {/*
          h-[72px]/sm:h-[76px] are arbitrary values (Tailwind's default
          scale has no step at exactly 72px/76px between h-16/64px and
          h-20/80px); lg:h-20 (80px) IS an exact default-scale step. Sized
          specifically to keep >=8px of breathing room around the new,
          larger logo (h-12/sm:h-14/lg:h-16) at every breakpoint, per this
          task's own requirement.
        */}
        <div className="flex h-[72px] items-center gap-2 sm:h-[76px] sm:gap-4 lg:h-20">
          <Logo homeLabel={homeLabel} size="lg" className="shrink-0" />

          {/*
            lg, not md: this must line up with the mobile block's own
            `lg:hidden` below (and the desktop search's `lg:block`) so the
            header has exactly ONE mobile<->desktop transition, not two
            staggered ones. A `md:768px` nav here previously turned on
            before the mobile search+pill block turned off at `lg:1024px`,
            and Logo + nav items + search didn't quite fit in that
            in-between 768-1023px window (a real, verified overflow at
            exactly 768px).
          */}
          <nav
            aria-label={dictionary.nav.mainNavLabel}
            className="hidden shrink-0 lg:flex lg:justify-start"
          >
            <ul className="flex items-center gap-1">
              <CategoriesDesktopDropdown label={dictionary.nav.categories} items={categoryNavItems} />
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
            {/*
              Language selector temporarily hidden (cleanup task, section
              4): translation QUALITY for MS/ZH-CN needs review before it's
              shown to real visitors again. Nothing about the underlying
              i18n system is removed — LanguageSwitcher.tsx, every
              src/i18n/messages/*.ts dictionary, the cookie-based locale
              resolution in get-locale-context.ts, and every translated
              string all remain fully intact and functional; the public
              site simply defaults to English (the same default an OTHER-
              bucket visitor already got) until this is re-enabled by
              restoring the line below. See src/i18n/config.ts for the full
              locale-resolution matrix, which is untouched.
            */}
            {/* <LanguageSwitcher /> */}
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
              <CategoriesMobileDisclosure label={dictionary.nav.categories} items={categoryNavItems} />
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

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export interface CategoryNavItem {
  slug: string;
  name: string;
  href: string;
}

interface CategoriesDesktopDropdownProps {
  label: string;
  items: CategoryNavItem[];
}

/**
 * Desktop "Categories" nav item — hover OR click/keyboard opens a dropdown
 * of the real canonical categories (src/config/categories.ts, passed in as
 * `items` — never a second hardcoded taxonomy). A small client island
 * inside the otherwise server-rendered SiteHeader, since hover/keyboard/
 * auto-close-on-navigate state genuinely needs the client.
 *
 * Thin wrapper: `key={pathname}` forces a fresh instance (state reset to
 * closed) on every route change, rather than calling setState from inside
 * a useEffect keyed on pathname — a client-side Link navigation does not
 * unmount SiteHeader itself (it lives in the shared public layout), so
 * `open` would otherwise persist across routes without this.
 */
export function CategoriesDesktopDropdown(props: CategoriesDesktopDropdownProps) {
  const pathname = usePathname();

  return <CategoriesDesktopDropdownImpl key={pathname} {...props} />;
}

function CategoriesDesktopDropdownImpl({ label, items }: CategoriesDesktopDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLLIElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [open]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLLIElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  return (
    <li
      ref={containerRef}
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="rounded-lg px-3 py-2 text-sm font-medium text-ink-700 hover:bg-canvas hover:text-ink-900"
      >
        {label}
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={label}
          className="absolute top-full left-0 z-50 mt-1 w-56 rounded-xl border border-line bg-surface py-2 shadow-lg"
        >
          {items.map((item) => (
            <Link
              key={item.slug}
              href={item.href}
              role="menuitem"
              className="block px-4 py-2 text-sm text-ink-700 hover:bg-canvas hover:text-ink-900"
            >
              {item.name}
            </Link>
          ))}
        </div>
      ) : null}
    </li>
  );
}

interface CategoriesMobileDisclosureProps {
  label: string;
  items: CategoryNavItem[];
}

/**
 * Mobile "Categories" nav item — tap/expand instead of hover, per task
 * requirement. A native `<details>` disclosure needs no JS at all for its
 * own open/close behavior (fully keyboard/screen-reader accessible by
 * default); `key={pathname}` forces a fresh, closed instance on navigation
 * (SiteHeader persists across client-side route changes, so an
 * uncontrolled `<details>` would otherwise stay open across pages).
 */
export function CategoriesMobileDisclosure({ label, items }: CategoriesMobileDisclosureProps) {
  const pathname = usePathname();

  return (
    <li>
      <details key={pathname} className="inline-block align-top">
        <summary className="inline-block cursor-pointer rounded-full border border-line px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-700 select-none">
          {label}
        </summary>
        <ul className="mt-2 space-y-1 pl-2">
          {items.map((item) => (
            <li key={item.slug}>
              <Link
                href={item.href}
                className="inline-block rounded-full border border-line px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-700"
              >
                {item.name}
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

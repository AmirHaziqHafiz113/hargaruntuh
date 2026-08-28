import type { Locale } from "@/i18n/config";
import { getLocaleContext } from "@/i18n/get-locale-context";
import { setLocaleAction } from "@/i18n/actions";
import { cn } from "@/lib/utils";

/**
 * Each option is labeled in its OWN language (not translated into the
 * currently active one) — the conventional pattern for a language
 * switcher, and exactly what this task's spec shows literally: China sees
 * "中文 | English", Malaysia sees "English | Bahasa Melayu".
 */
const LOCALE_DISPLAY_NAMES: Record<Locale, string> = {
  en: "English",
  ms: "Bahasa Melayu",
  "zh-CN": "中文",
};

/**
 * A plain Server Component — no client JavaScript needed. Each option is
 * its own `<form action={setLocaleAction.bind(null, locale)}>`; submitting
 * sets the `cheapskit_locale` cookie (after server-side validation against
 * the CURRENT region — see src/i18n/actions.ts) and revalidates the public
 * route group, re-rendering the current page in the new language without
 * navigating away from it.
 *
 * Renders nothing at all when the visitor's country only has one allowed
 * language (a useless one-option switcher is worse than no switcher).
 */
export async function LanguageSwitcher() {
  const { locale, allowedLocales } = await getLocaleContext();

  if (allowedLocales.length < 2) {
    return null;
  }

  return (
    <nav aria-label="Language" className="flex items-center gap-1 text-xs sm:gap-1.5 sm:text-sm">
      {allowedLocales.map((optionLocale, index) => {
        const isActive = optionLocale === locale;
        const boundAction = setLocaleAction.bind(null, optionLocale);

        return (
          <span key={optionLocale} className="flex items-center gap-1 sm:gap-1.5">
            {index > 0 ? (
              <span className="text-ink-300" aria-hidden="true">
                |
              </span>
            ) : null}
            <form action={boundAction}>
              <button
                type="submit"
                aria-current={isActive || undefined}
                disabled={isActive}
                className={cn(
                  "rounded-md px-1 py-1.5 font-medium whitespace-nowrap sm:px-1.5",
                  isActive ? "text-ink-900" : "text-ink-500 hover:text-brand-600"
                )}
              >
                {LOCALE_DISPLAY_NAMES[optionLocale]}
              </button>
            </form>
          </span>
        );
      })}
    </nav>
  );
}

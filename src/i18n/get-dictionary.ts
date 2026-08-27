import "server-only";

import type { Locale } from "./config";
import { getLocaleContext } from "./get-locale-context";
import { en } from "./messages/en";
import { ms } from "./messages/ms";
import { zhCN } from "./messages/zh-CN";
import type { Dictionary } from "./messages/types";

const DICTIONARIES: Record<Locale, Dictionary> = {
  en,
  ms,
  "zh-CN": zhCN,
};

export function getDictionaryForLocale(locale: Locale): Dictionary {
  return DICTIONARIES[locale];
}

/**
 * The common case for a public Server Component: resolve the current
 * request's effective locale AND its dictionary in one call.
 * `getLocaleContext()` is itself `cache()`d, so calling this from several
 * components in the same request is cheap.
 */
export async function getDictionary(): Promise<{ dictionary: Dictionary; locale: Locale }> {
  const context = await getLocaleContext();

  return { dictionary: getDictionaryForLocale(context.locale), locale: context.locale };
}

export type { Dictionary, Locale };

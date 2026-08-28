import Link from "next/link";

import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { cn } from "@/lib/utils";
import type { Category } from "@/types";

interface CategoryCardProps {
  category: Category;
  href?: string;
  /** Localized display name — see dictionary.categories (src/i18n/messages/*); category.name itself is an internal/unlocalized fallback only. */
  name: string;
  /** Localized display description — see dictionary.categories. */
  description: string;
  /** Already-localized, e.g. dictionary.home.dealCount(count) — callers pass a count of 0 rather than omitting it when unknown/unavailable, never a fabricated number. */
  dealCountLabel: string;
}

export function CategoryCard({ category, href = "#latest-deals", name, description, dealCountLabel }: CategoryCardProps) {
  return (
    <Link
      href={href}
      className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface p-3 transition-colors hover:border-brand-300 hover:bg-brand-50/60 sm:flex-col sm:items-start sm:gap-4 sm:p-4"
    >
      <span
        className={cn(
          "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg",
          category.tintClass,
        )}
      >
        <CategoryIcon name={category.slug} className="h-6 w-6" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-ink-900">{name}</span>
        <span className="block truncate text-xs text-ink-500">{description}</span>
        <span className="mt-1 block text-xs font-medium text-ink-400 tabular-nums">
          {dealCountLabel}
        </span>
      </span>
    </Link>
  );
}

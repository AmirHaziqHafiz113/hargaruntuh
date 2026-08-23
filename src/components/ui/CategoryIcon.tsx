import type { ReactNode } from "react";

import type { CategorySlug } from "@/types";

/**
 * Inline SVG glyphs — no external image requests, nothing that can break.
 * Also used as the placeholder artwork on deal cards until real images exist.
 */
const paths: Record<CategorySlug, ReactNode> = {
  electronics: (
    <>
      <rect x="3" y="5" width="18" height="11" rx="2" />
      <path d="M2 19.5h20" />
    </>
  ),
  "home-living": (
    <>
      <path d="M3 10.5 12 3.5l9 7" />
      <path d="M5.5 9.5V20.5h13V9.5" />
      <path d="M10 20.5v-5h4v5" />
    </>
  ),
  beauty: (
    <>
      <path d="M12 3.5s5.5 6 5.5 9.5a5.5 5.5 0 1 1-11 0C6.5 9.5 12 3.5 12 3.5Z" />
      <path d="M9.5 13.5a2.5 2.5 0 0 0 2.5 2.5" />
    </>
  ),
  fashion: (
    <>
      <path d="M9 3.5 4.5 6l1.8 3.4L8.5 8.3V20.5h7V8.3l2.2 1.1L19.5 6 15 3.5" />
      <path d="M9 3.5a3 3 0 0 0 6 0" />
    </>
  ),
  gaming: (
    <>
      <rect x="2.5" y="8" width="19" height="9.5" rx="4.75" />
      <path d="M7 11v3.5M5.25 12.75h3.5" />
      <path d="M15.75 12h.01M18 14h.01" />
    </>
  ),
  appliances: (
    <>
      <rect x="4.5" y="3" width="15" height="18" rx="2.5" />
      <circle cx="12" cy="14" r="4" />
      <path d="M8 6.5h.01M11 6.5h.01" />
    </>
  ),
  "baby-kids": (
    <>
      <circle cx="12" cy="12.5" r="5" />
      <circle cx="6.5" cy="7.5" r="2.5" />
      <circle cx="17.5" cy="7.5" r="2.5" />
      <path d="M9.5 13.5c1 1.8 4 1.8 5 0" />
    </>
  ),
  automotive: (
    <>
      <path d="M3 16.5v-3l2-5.5h14l2 5.5v3" />
      <path d="M3 16.5h18" />
      <circle cx="7.5" cy="17" r="1.8" />
      <circle cx="16.5" cy="17" r="1.8" />
    </>
  ),
};

interface CategoryIconProps {
  name: CategorySlug;
  className?: string;
}

export function CategoryIcon({ name, className }: CategoryIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {paths[name]}
    </svg>
  );
}

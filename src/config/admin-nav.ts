export interface AdminNavItem {
  label: string;
  href: string;
  /** False for a section not built yet — rendered as a non-interactive label rather than a Link. */
  enabled: boolean;
}

/**
 * The full admin area map, prepared ahead of building each section one at a
 * time. "Overview", "Deals", "Products", "Listings", "Imports" and "Sources"
 * are enabled; the rest are intentionally not clickable rather than linking
 * to a 404 or a placeholder page — this keeps the nav honest about what
 * exists without needing a stub route file per future section.
 */
export const adminNav: AdminNavItem[] = [
  { label: "Overview", href: "/admin", enabled: true },
  { label: "Deals", href: "/admin/deals", enabled: true },
  { label: "Products", href: "/admin/products", enabled: true },
  { label: "Listings", href: "/admin/listings", enabled: true },
  { label: "Merchants", href: "/admin/merchants", enabled: false },
  { label: "Imports", href: "/admin/imports", enabled: true },
  { label: "Sources", href: "/admin/sources", enabled: true },
  { label: "Analytics", href: "/admin/analytics", enabled: true },
  { label: "Social", href: "/admin/social", enabled: true },
  { label: "Alerts", href: "/admin/alerts", enabled: true },
  { label: "Clicks", href: "/admin/clicks", enabled: false },
  { label: "Operations", href: "/admin/operations", enabled: true },
];

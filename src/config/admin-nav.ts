import type { ComponentType, SVGProps } from "react";

import {
  AlertsIcon,
  AnalyticsIcon,
  DashboardIcon,
  DealsIcon,
  ImportsIcon,
  ListingsIcon,
  MerchantsIcon,
  OperationsIcon,
  ProductsIcon,
  SocialIcon,
  SourcesIcon,
} from "@/components/admin/ui/icons";

export interface AdminNavItem {
  label: string;
  href: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** False for a section not built yet — rendered as a non-interactive label rather than a Link. */
  enabled: boolean;
}

export interface AdminNavGroup {
  label: string;
  items: AdminNavItem[];
}

/**
 * The full admin area map, grouped for the sidebar (Admin IA cleanup task:
 * Overview / Catalog / Acquisition / Monitoring / Growth — a route
 * reorganization of NAVIGATION only, every href is unchanged from before
 * this task; no route was moved, renamed, or added). "Merchants" and
 * "Clicks" are intentionally not clickable rather than linking to a 404 or
 * a placeholder page — this keeps the nav honest about what exists without
 * needing a stub route file per future section; "Merchants" in particular
 * is deliberately NOT promoted anywhere despite the new grouping (task:
 * "if Merchants is currently disabled/incomplete, do not artificially
 * promote it") — it stays exactly where it already was, still disabled.
 */
export const adminNavGroups: AdminNavGroup[] = [
  {
    label: "Overview",
    items: [{ label: "Dashboard", href: "/admin", icon: DashboardIcon, enabled: true }],
  },
  {
    label: "Catalog",
    items: [
      { label: "Deals", href: "/admin/deals", icon: DealsIcon, enabled: true },
      { label: "Products", href: "/admin/products", icon: ProductsIcon, enabled: true },
      { label: "Listings", href: "/admin/listings", icon: ListingsIcon, enabled: true },
      { label: "Merchants", href: "/admin/merchants", icon: MerchantsIcon, enabled: false },
    ],
  },
  {
    label: "Acquisition",
    items: [
      { label: "Sources", href: "/admin/sources", icon: SourcesIcon, enabled: true },
      { label: "Shopee Intake", href: "/admin/sources/shopee", icon: DealsIcon, enabled: true },
      { label: "Imports", href: "/admin/imports", icon: ImportsIcon, enabled: true },
    ],
  },
  {
    label: "Monitoring",
    items: [
      { label: "Operations", href: "/admin/operations", icon: OperationsIcon, enabled: true },
      { label: "Retailers", href: "/admin/retailers", icon: OperationsIcon, enabled: true },
      { label: "Watch Diagnostic", href: "/admin/watcher/diagnostic", icon: OperationsIcon, enabled: true },
      { label: "Price Intelligence", href: "/admin/intelligence", icon: OperationsIcon, enabled: true },
      { label: "Smart Discovery", href: "/admin/discovery", icon: OperationsIcon, enabled: true },
      { label: "Product Freshness", href: "/admin/monitoring/freshness", icon: OperationsIcon, enabled: true },
      { label: "Alerts", href: "/admin/alerts", icon: AlertsIcon, enabled: true },
    ],
  },
  {
    label: "Growth",
    items: [
      { label: "Analytics", href: "/admin/analytics", icon: AnalyticsIcon, enabled: true },
      { label: "Marketing Desk", href: "/admin/marketing", icon: SocialIcon, enabled: true },
      { label: "Performance", href: "/admin/performance", icon: AnalyticsIcon, enabled: true },
      { label: "Social", href: "/admin/social", icon: SocialIcon, enabled: true },
      { label: "Clicks", href: "/admin/clicks", icon: AnalyticsIcon, enabled: false },
    ],
  },
];

/** Flat list — kept for any caller that just needs "every nav item" without the group structure (e.g. active-route matching). */
export const adminNav: AdminNavItem[] = adminNavGroups.flatMap((group) => group.items);

/**
 * Which nav item is "active" for a given pathname. `/admin` only matches
 * itself exactly (otherwise it would always match, since every admin path
 * starts with `/admin`); every other item matches its own path OR any
 * deeper path under it (e.g. `/admin/imports/abc123` still highlights
 * "Imports"). Pure — no Next.js router dependency, so it's directly
 * testable and reusable by both the desktop sidebar and the mobile drawer.
 */
export function isAdminNavItemActive(item: AdminNavItem, pathname: string): boolean {
  if (item.href === "/admin") {
    return pathname === "/admin";
  }

  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

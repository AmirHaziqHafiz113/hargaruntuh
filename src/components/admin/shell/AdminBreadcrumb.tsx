"use client";

import { usePathname } from "next/navigation";

import { adminNav, isAdminNavItemActive } from "@/config/admin-nav";

/**
 * Top bar breadcrumb — "Admin / {section}" (or just "Admin" on the
 * dashboard itself). Deliberately terser than the page's own
 * AdminPageHeader title (task's own "do not duplicate page title
 * excessively" — e.g. this reads "Admin / Social" while the page heading
 * below reads "Social Posts").
 */
export function AdminBreadcrumb() {
  const pathname = usePathname();
  const activeItem = adminNav.find((item) => item.enabled && isAdminNavItemActive(item, pathname));

  return (
    <p className="truncate text-sm font-medium text-ink-500">
      <span className="text-ink-900">Admin</span>
      {activeItem && activeItem.href !== "/admin" ? <span> / {activeItem.label}</span> : null}
    </p>
  );
}

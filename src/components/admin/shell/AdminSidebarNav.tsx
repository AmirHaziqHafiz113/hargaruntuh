"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { adminNavGroups, isAdminNavItemActive } from "@/config/admin-nav";
import { cn } from "@/lib/utils";

interface AdminSidebarNavProps {
  /** Called after a link is clicked — the mobile drawer uses this to close itself on navigation. Desktop sidebar omits it. */
  onNavigate?: () => void;
}

/**
 * The grouped nav list itself — shared verbatim between the always-visible
 * desktop `<aside>` and the mobile drawer's body (task's own "collapsed
 * sidebar... mobile drawer navigation" requirements both read from this
 * ONE component, so the two never drift apart). Client-only because
 * highlighting the active route needs `usePathname()` — a small,
 * justified client island (task's own "small client islands only for
 * modal/drawer/interactivity" allowance), the surrounding shell chrome
 * stays server-rendered.
 *
 * Imports `adminNavGroups` itself rather than receiving it as a prop:
 * each `AdminNavItem.icon` is a React component reference, and component
 * references cannot cross the Server -> Client prop boundary (they aren't
 * serializable). Importing the config directly keeps the whole nav
 * (data + icons + rendering) on the client side of that boundary instead.
 */
export function AdminSidebarNav({ onNavigate }: AdminSidebarNavProps) {
  const pathname = usePathname();

  return (
    <nav aria-label="Admin navigation" className="flex flex-col gap-5">
      {adminNavGroups.map((group) => (
        <div key={group.label}>
          <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-wide text-ink-400 uppercase">{group.label}</p>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const active = isAdminNavItemActive(item, pathname);
              const Icon = item.icon;

              return (
                <li key={item.href}>
                  {item.enabled ? (
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                        active
                          ? "bg-brand-50 text-brand-700"
                          : "text-ink-600 hover:bg-canvas hover:text-ink-900"
                      )}
                    >
                      <Icon className={cn("h-4.5 w-4.5 shrink-0", active ? "text-brand-600" : "text-ink-400")} />
                      {item.label}
                    </Link>
                  ) : (
                    <span
                      title="Not available yet"
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-ink-300"
                    >
                      <Icon className="h-4.5 w-4.5 shrink-0 text-ink-300" />
                      {item.label}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

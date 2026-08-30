"use client";

import { useEffect, useState } from "react";

import type { AdminNavGroup } from "@/config/admin-nav";
import { signOutAction } from "@/lib/auth/actions";
import type { AdminIdentity } from "@/lib/auth/types";

import { AdminSidebarNav } from "./AdminSidebarNav";
import { CloseIcon, MenuIcon } from "../ui/icons";

interface AdminMobileNavProps {
  groups: AdminNavGroup[];
  admin: AdminIdentity;
}

/**
 * The mobile hamburger trigger + slide-over drawer (task's own "mobile
 * drawer navigation" requirement). Renders as a single component (trigger
 * button + conditional drawer) so the top bar only needs to place one
 * element rather than wiring shared open-state across two files.
 *
 * ESC closes it, the backdrop closes it, and choosing a nav link closes it
 * (AdminSidebarNav's onNavigate) — task's own "ESC closes modal where
 * appropriate" / general mobile-nav-usability requirements.
 */
export function AdminMobileNav({ groups, admin }: AdminMobileNavProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation menu"
        aria-expanded={open}
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink-700 hover:border-brand-300 hover:text-brand-600 lg:hidden"
      >
        <MenuIcon className="h-5 w-5" />
      </button>

      {open ? (
        <div
          role="presentation"
          className="fixed inset-0 z-50 flex lg:hidden"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setOpen(false);
            }
          }}
        >
          <div className="absolute inset-0 bg-black/40" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Admin navigation"
            className="relative flex h-full w-72 max-w-[85vw] flex-col bg-surface p-4 shadow-lg"
          >
            <div className="mb-4 flex items-center justify-between">
              <span className="text-sm font-bold text-ink-900">Cheapskit Admin</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 hover:bg-canvas hover:text-ink-700"
              >
                <CloseIcon className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              <AdminSidebarNav groups={groups} onNavigate={() => setOpen(false)} />
            </div>

            <div className="mt-4 border-t border-line pt-3">
              <div className="mb-2 px-1 text-xs leading-tight">
                <p className="truncate font-medium text-ink-900">{admin.email ?? admin.userId}</p>
                <p className="text-ink-500 capitalize">{admin.role.replace("_", " ")}</p>
              </div>
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="inline-flex h-8 w-full items-center justify-center rounded-lg border border-line text-xs font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
                >
                  Sign Out
                </button>
              </form>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

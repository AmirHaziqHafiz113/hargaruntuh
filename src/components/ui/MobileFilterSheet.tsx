"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

interface MobileFilterSheetProps {
  /** The actual filter/sort form — rendered exactly ONCE (never duplicated), positioned as an inline panel at `lg:` widths and as a slide-up sheet below that. */
  children: ReactNode;
  /** Trigger button label, e.g. dictionary.common.filters ("Filters"). */
  triggerLabel: string;
  /** Close button aria-label, e.g. dictionary.common.closeFilters. */
  closeLabel: string;
  /** Count badge on the trigger button when > 0 — omitted entirely at 0 rather than showing "(0)". */
  activeCount?: number;
}

/**
 * Mobile-only filter drawer wrapper around an existing plain `<form
 * method="get">` filter panel (DealFilterForm/ProductCatalogForm) — the form
 * itself is untouched and still works with zero JavaScript; this component
 * only adds a show/hide affordance so the filter panel doesn't permanently
 * occupy a third of the screen on a phone.
 *
 * `children` renders exactly once. Below the `lg` breakpoint it is
 * `hidden` unless `open`, in which case it becomes a fixed bottom sheet; at
 * `lg` and above the responsive utility classes force it back to a plain
 * static, always-visible block regardless of `open` — the same
 * `hidden md:flex` cascade pattern already used by SiteHeader. Rendering the
 * form only once avoids duplicate `id`/`name` attributes that two separate
 * copies of the same form would otherwise produce.
 */
export function MobileFilterSheet({ children, triggerLabel, closeLabel, activeCount = 0 }: MobileFilterSheetProps) {
  const [open, setOpen] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const triggerButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    closeButtonRef.current?.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  function closeAndReturnFocus() {
    setOpen(false);
    triggerButtonRef.current?.focus();
  }

  return (
    <div>
      <button
        ref={triggerButtonRef}
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-ink-700 lg:hidden"
        aria-haspopup="dialog"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
          <path d="M4 6h16M7 12h10M10 18h4" />
        </svg>
        {triggerLabel}
        {activeCount > 0 ? (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1 text-xs font-bold text-white tabular-nums">
            {activeCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          // A fixed black scrim, not a token-based color: it must stay dark
          // regardless of theme, and ink-900 specifically means "primary
          // text colour" (light in the dark theme) — reusing it here would
          // turn the backdrop white instead of dimming the page.
          className="fixed inset-0 z-50 bg-black/50 lg:hidden"
          onClick={() => closeAndReturnFocus()}
          aria-hidden="true"
        />
      ) : null}

      <div
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        aria-label={open ? triggerLabel : undefined}
        className={
          open
            ? "fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl border-t border-line bg-elevated p-4 shadow-lg lg:static lg:z-auto lg:mt-0 lg:block lg:max-h-none lg:overflow-visible lg:rounded-xl lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
            : "hidden lg:static lg:z-auto lg:mt-0 lg:block lg:max-h-none lg:overflow-visible lg:rounded-xl lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
        }
      >
        <div className="mb-3 flex items-center justify-between lg:hidden">
          <span className="text-sm font-semibold text-ink-900">{triggerLabel}</span>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => closeAndReturnFocus()}
            aria-label={closeLabel}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-500 hover:bg-canvas hover:text-ink-900"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-5 w-5" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}

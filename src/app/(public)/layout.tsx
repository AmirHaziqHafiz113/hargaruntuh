import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";

/**
 * The public customer-site shell — everything that used to live directly in
 * the root layout (src/app/layout.tsx) before /admin needed its own,
 * unrelated shell. This route group ((public)) contributes no path segment,
 * so every page nested under src/app/(public)/ keeps its existing URL
 * exactly (e.g. src/app/(public)/deals/page.tsx is still just `/deals`).
 *
 * `min-h-screen` (not `min-h-full`) on this wrapper: it needs to fill the
 * viewport on its own regardless of the root layout's own height chain, so
 * the sticky-footer flex trick (`flex-1` on <main>) keeps working
 * independent of what any ancestor does.
 */
export default function PublicLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}

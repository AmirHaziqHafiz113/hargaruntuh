import Link from "next/link";
import type { Metadata } from "next";

import { MergeDuplicateProductsButton } from "@/components/admin/catalog/MergeDuplicateProductsButton";
import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { findPotentialDuplicateProducts, type PotentialDuplicatePair } from "@/catalog/product-identity/find-potential-duplicates";

export const metadata: Metadata = {
  title: "Admin — Potential Duplicate Products",
  robots: { index: false, follow: false },
};

function pairKey(pair: PotentialDuplicatePair): string {
  return [pair.productA.id, pair.productB.id].sort().join("_");
}

/**
 * Read-only candidate scan (task section 13) — never merges anything
 * itself. "Not Same Product" is persisted only as a `dismissed=` query
 * param on THIS page's own URL, not in the database: the audit found no
 * existing column for a durable "these are different products" decision,
 * and this task's own instruction (section 15) is to report that
 * limitation rather than invent a migration for it. See this page's own
 * "not persisted" note below for the exact schema this WOULD need.
 *
 * Proposed schema, if approved later:
 *   create table product_duplicate_dismissals (
 *     product_id_a uuid not null references products(id),
 *     product_id_b uuid not null references products(id),
 *     dismissed_at timestamptz not null default now(),
 *     dismissed_by uuid references auth.users(id),
 *     primary key (product_id_a, product_id_b)
 *   );
 * — deliberately NOT applied here; this page works safely without it,
 * just without cross-session persistence.
 */
export default async function AdminDuplicateProductsPage(props: PageProps<"/admin/products/duplicates">) {
  const rawSearchParams = await props.searchParams;
  const dismissedParam = rawSearchParams.dismissed;
  const dismissed = new Set(
    (Array.isArray(dismissedParam) ? dismissedParam.join(",") : (dismissedParam ?? "")).split(",").filter(Boolean)
  );

  const allPairs = await findPotentialDuplicateProducts();
  const pairs = allPairs.filter((pair) => !dismissed.has(pairKey(pair)));

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Potential Duplicate Products"
        description="Candidate pairs found by the same deterministic identity matcher every ingestion path uses. Nothing here merges automatically — review and confirm each pair."
      />

      <div className="rounded-xl border border-warn-600/20 bg-warn-50 p-3 text-xs text-warn-800">
        &ldquo;Not Same Product&rdquo; is remembered only in this page&apos;s link for this session/device — it is not
        yet saved to the database, so the same pair may resurface after navigating away without the `dismissed`
        link. See this page&apos;s source comment for the schema this would need if persistence is approved.
      </div>

      {pairs.length === 0 ? (
        <AdminCard>
          <p className="text-sm text-ink-500">No potential duplicates found in the current catalogue scan.</p>
        </AdminCard>
      ) : (
        <div className="space-y-4">
          {pairs.map((pair) => {
            const key = pairKey(pair);
            const dismissHref = `/admin/products/duplicates?dismissed=${encodeURIComponent(Array.from(new Set([...dismissed, key])).join(","))}`;

            return (
              <AdminCard key={key}>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span
                    className={
                      pair.confidence === "HIGH"
                        ? "rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700"
                        : "rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700"
                    }
                  >
                    {pair.confidence} confidence — {pair.basis === "brand_model_exact" ? "brand + model match" : "normalized token overlap"}
                  </span>
                  <Link href={dismissHref} className="text-xs font-semibold text-ink-500 hover:text-ink-900">
                    Not Same Product
                  </Link>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {([pair.productA, pair.productB] as const).map((product, index) => {
                    const other = index === 0 ? pair.productB : pair.productA;

                    return (
                      <div key={product.id} className="rounded-lg border border-line p-3">
                        <p className="text-sm font-semibold text-ink-900">{product.name}</p>
                        <p className="mt-1 text-xs text-ink-500">
                          Brand: {product.brand ?? "—"} · Listings: {product.listingCount}
                        </p>
                        <Link href={`/admin/products/${product.id}/edit`} className="mt-1 inline-block text-xs font-semibold text-brand-600 underline">
                          View product
                        </Link>
                        <div className="mt-2">
                          <MergeDuplicateProductsButton survivorId={product.id} survivorName={product.name} loserId={other.id} loserName={other.name} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </AdminCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

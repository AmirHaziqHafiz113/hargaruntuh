import Link from "next/link";

import { AdminProductLifecycleActions } from "@/components/admin/catalog/AdminProductLifecycleActions";
import { Badge } from "@/components/ui/Badge";
import { formatDateTime, formatPrice } from "@/lib/format";
import type { AdminProductRow } from "@/lib/admin/catalog/types";

interface AdminProductsTableProps {
  products: AdminProductRow[];
}

const STATUS_BADGE_TONE: Record<AdminProductRow["status"], "save" | "neutral" | "danger"> = {
  active: "save",
  hidden: "neutral",
  archived: "danger",
};

export function AdminProductsTable({ products }: AdminProductsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Product</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Category</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Listings</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Marketplaces</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Active Price Range</th>
            <th scope="col" className="py-2 pr-4 font-medium">Best Deal</th>
            <th scope="col" className="py-2 pr-4 font-medium">Created</th>
            <th scope="col" className="py-2 font-medium text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => (
            <tr key={product.productId} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
              <td className="py-2.5 pr-4">
                <Link
                  href={`/products/${product.productSlug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block max-w-56 truncate font-semibold text-ink-900 hover:text-brand-600"
                >
                  {product.productName}
                </Link>
                {product.brand ? (
                  <p className="truncate text-xs text-ink-500">{product.brand}</p>
                ) : null}
              </td>

              <td className="py-2.5 pr-4">
                <Badge tone={STATUS_BADGE_TONE[product.status]}>{product.status}</Badge>
              </td>

              <td className="py-2.5 pr-4 text-ink-700">{product.categoryName ?? "—"}</td>

              <td className="py-2.5 pr-4 text-right tabular-nums">
                <p className="text-ink-900">
                  {product.activeListingCount} / {product.listingCount}
                </p>
                <p className="text-[11px] text-ink-500">active / total</p>
              </td>

              <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                {product.marketplaceCount}
              </td>

              <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                {product.lowestActivePrice !== null && product.highestActivePrice !== null ? (
                  product.lowestActivePrice === product.highestActivePrice ? (
                    formatPrice(product.lowestActivePrice)
                  ) : (
                    `${formatPrice(product.lowestActivePrice)} – ${formatPrice(product.highestActivePrice)}`
                  )
                ) : (
                  "N/A"
                )}
              </td>

              <td className="py-2.5 pr-4">
                {product.hasActiveDeal ? (
                  <div className="flex flex-col gap-0.5">
                    <Badge tone="save">
                      {product.bestActiveDealDiscountPercent !== null
                        ? `-${product.bestActiveDealDiscountPercent.toFixed(2)}%`
                        : "Active"}
                    </Badge>
                    {product.bestActiveDealScore !== null ? (
                      <span className="text-[11px] text-ink-500">
                        Score {product.bestActiveDealScore.toFixed(2)}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-xs text-ink-400">None</span>
                )}
              </td>

              <td className="py-2.5 pr-4 text-xs text-ink-500">{formatDateTime(product.createdAt)}</td>

              <td className="py-2.5">
                <div className="flex flex-col items-end gap-1.5">
                  <div className="flex gap-2 text-xs">
                    <Link href={`/products/${product.productSlug}`} target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline">
                      View
                    </Link>
                    <Link href={`/admin/products/${product.productId}/edit`} className="text-brand-600 hover:underline">
                      Edit
                    </Link>
                  </div>
                  <AdminProductLifecycleActions productId={product.productId} status={product.status} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { formatDateTime, formatPrice } from "@/lib/format";
import type { AdminProductRow } from "@/lib/admin/catalog/types";

interface AdminProductsTableProps {
  products: AdminProductRow[];
}

export function AdminProductsTable({ products }: AdminProductsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1000px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Produk</th>
            <th scope="col" className="py-2 pr-4 font-medium">Kategori</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Penyenaraian</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Marketplace</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Julat Harga Aktif</th>
            <th scope="col" className="py-2 pr-4 font-medium">Deal Terbaik</th>
            <th scope="col" className="py-2 font-medium">Dicipta</th>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => (
            <tr key={product.productId} className="border-b border-line/60 align-top last:border-0">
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

              <td className="py-2.5 pr-4 text-ink-700">{product.categoryName ?? "—"}</td>

              <td className="py-2.5 pr-4 text-right tabular-nums">
                <p className="text-ink-900">
                  {product.activeListingCount} / {product.listingCount}
                </p>
                <p className="text-[11px] text-ink-500">aktif / jumlah</p>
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
                        : "Aktif"}
                    </Badge>
                    {product.bestActiveDealScore !== null ? (
                      <span className="text-[11px] text-ink-500">
                        Skor {product.bestActiveDealScore.toFixed(2)}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-xs text-ink-400">Tiada</span>
                )}
              </td>

              <td className="py-2.5 text-xs text-ink-500">{formatDateTime(product.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { formatDateTime, formatPrice } from "@/lib/format";
import type { AdminListingRow } from "@/lib/admin/catalog/types";
import { cn } from "@/lib/utils";

interface AdminListingsTableProps {
  listings: AdminListingRow[];
}

export function AdminListingsTable({ listings }: AdminListingsTableProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1300px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">Penyenaraian</th>
            <th scope="col" className="py-2 pr-4 font-medium">Produk</th>
            <th scope="col" className="py-2 pr-4 font-medium">Marketplace / Peniaga</th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">Harga</th>
            <th scope="col" className="py-2 pr-4 font-medium">Stok / Penilaian</th>
            <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            <th scope="col" className="py-2 pr-4 font-medium">Deal</th>
            <th scope="col" className="py-2 pr-4 font-medium">Kesihatan Harga</th>
            <th scope="col" className="py-2 font-medium">Kemas Kini</th>
          </tr>
        </thead>
        <tbody>
          {listings.map((listing) => (
            <tr key={listing.listingId} className="border-b border-line/60 align-top last:border-0">
              <td className="py-2.5 pr-4">
                <p className="max-w-52 truncate font-semibold text-ink-900">{listing.listingTitle}</p>
                {listing.variantLabel ? (
                  <p className="text-xs text-ink-500">{listing.variantLabel}</p>
                ) : null}
                <p className="text-[11px] text-ink-400">{listing.externalVariantId}</p>
              </td>

              <td className="py-2.5 pr-4">
                {listing.productSlug ? (
                  <Link
                    href={`/products/${listing.productSlug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block max-w-44 truncate text-ink-700 hover:text-brand-600"
                  >
                    {listing.productName}
                  </Link>
                ) : (
                  <p className="max-w-44 truncate text-ink-700">{listing.productName}</p>
                )}
              </td>

              <td className="py-2.5 pr-4 text-ink-700">
                <p>{listing.marketplaceName}</p>
                {listing.merchantName ? (
                  <p className="truncate text-xs text-ink-500">{listing.merchantName}</p>
                ) : null}
              </td>

              <td className="py-2.5 pr-4 text-right tabular-nums">
                <p className="font-semibold text-ink-900">{formatPrice(listing.currentPrice)}</p>
                {listing.originalPrice !== null ? (
                  <p className="text-[11px] text-ink-400 line-through">
                    {formatPrice(listing.originalPrice)}
                  </p>
                ) : null}
              </td>

              <td className="py-2.5 pr-4 text-xs text-ink-500">
                <p>{listing.stockStatus ?? "—"}</p>
                {listing.rating !== null ? (
                  <p className="tabular-nums">
                    ★ {listing.rating.toFixed(1)}
                    {listing.reviewCount !== null ? ` (${listing.reviewCount})` : ""}
                  </p>
                ) : null}
              </td>

              <td className="py-2.5 pr-4">
                <span className={cn("font-medium", listing.isActive ? "text-save-600" : "text-ink-400")}>
                  {listing.isActive ? "Aktif" : "Tidak Aktif"}
                </span>
              </td>

              <td className="py-2.5 pr-4">
                {listing.hasActiveDeal ? (
                  <div className="flex flex-col gap-0.5">
                    <Badge tone="save">
                      {listing.activeDealDiscountPercent !== null
                        ? `-${listing.activeDealDiscountPercent.toFixed(2)}%`
                        : "Aktif"}
                    </Badge>
                    {listing.activeDealScore !== null ? (
                      <span className="text-[11px] text-ink-500">
                        Skor {listing.activeDealScore.toFixed(2)}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-xs text-ink-400">Tiada</span>
                )}
              </td>

              <td className="py-2.5 pr-4 text-xs">
                <p className="text-ink-500">
                  {listing.priceHealth.observationCount} pemerhatian
                </p>
                <p className="text-ink-500">
                  Perubahan terakhir:{" "}
                  {listing.priceHealth.lastPriceChangeAt
                    ? formatDateTime(listing.priceHealth.lastPriceChangeAt)
                    : "—"}
                </p>
                {listing.priceHealth.observationCount === 0 ? (
                  <Badge tone="neutral" className="mt-1">
                    Tiada Sejarah
                  </Badge>
                ) : (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {listing.priceHealth.isStale ? (
                      <Badge tone="warn">Pemerhatian Lapuk</Badge>
                    ) : null}
                    {!listing.priceHealth.historyMatchesCurrent ? (
                      <Badge tone="warn">Tidak Sepadan Sejarah</Badge>
                    ) : null}
                  </div>
                )}
              </td>

              <td className="py-2.5 text-xs text-ink-500">{formatDateTime(listing.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

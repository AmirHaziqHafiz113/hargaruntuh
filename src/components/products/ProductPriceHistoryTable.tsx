import { siteConfig } from "@/config/site";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import { formatPrice, formatShortDate } from "@/lib/format";
import type { PriceHistoryRow } from "@/lib/products/price-history-view";

interface ProductPriceHistoryTableProps {
  rows: PriceHistoryRow[];
  dictionary: Dictionary;
  locale: Locale;
}

function ChangeCell({ changeAmount }: { changeAmount: number | null }) {
  if (changeAmount === null || changeAmount === 0) {
    return <span className="text-ink-400">—</span>;
  }

  if (changeAmount < 0) {
    return (
      <span className="font-semibold text-save-600">
        ↓ {formatPrice(Math.abs(changeAmount))}
      </span>
    );
  }

  return (
    // A literal Tailwind color, not a semantic token (same reasoning as
    // config/categories.ts's tintClass doc) — text-amber-400 is tuned to
    // stay readable against the public site's dark surface tokens.
    <span className="font-semibold text-amber-400">↑ {formatPrice(changeAmount)}</span>
  );
}

/**
 * Chronological Date / Price / Change list for the primary listing.
 * `rows` is already collapsed and capped for display — see
 * src/lib/products/price-history-view.ts. This renders exactly what it is
 * given; it does not recompute anything.
 */
export function ProductPriceHistoryTable({ rows, dictionary, locale }: ProductPriceHistoryTableProps) {
  if (rows.length === 0) {
    return <p className="text-sm text-ink-500">{dictionary.productDetail.noHistory(siteConfig.name)}</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs text-ink-500">
            <th scope="col" className="py-2 pr-4 font-medium">
              {dictionary.productDetail.tableDate}
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              {dictionary.productDetail.tablePrice}
            </th>
            <th scope="col" className="py-2 font-medium">
              {dictionary.productDetail.tableChange}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={`${row.observedAt}-${index}`}
              className="border-b border-line/60 last:border-0"
            >
              <td className="py-2 pr-4 text-ink-500 tabular-nums">
                {formatShortDate(row.observedAt, locale)}
              </td>
              <td className="py-2 pr-4 font-semibold text-ink-900 tabular-nums">
                {formatPrice(row.price)}
              </td>
              <td className="py-2 tabular-nums">
                <ChangeCell changeAmount={row.changeAmount} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

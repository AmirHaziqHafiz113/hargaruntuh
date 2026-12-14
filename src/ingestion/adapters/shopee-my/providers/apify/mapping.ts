/**
 * Maps one raw Apify Shopee dataset row to the EXISTING ShopeeCatalogItem
 * contract (../../types.ts), which mapShopeeItemToListing() then turns into a
 * NormalizedListing. Pure: no network, no database.
 *
 * Deliberately never sets `modelId`: the listing variant must stay the
 * default one so Apify-sourced listings dedupe against listings created by
 * the Chrome-extension / manual Shopee flow (src/shopee/analyze.ts always
 * uses DEFAULT_VARIANT_ID).
 *
 * Field names follow the xtracto/shopee-search actor's documented output
 * (shop_id, item_id, name, url, image_url, price, original_price, rating,
 * rating_count, sold_count, currency; with fetchDetail also `shop.name`).
 */

import { parseOptionalMyrAmount, parseMyrAmount } from "../../price";
import type { ShopeeCatalogItem } from "../../types";

export type ApifyMappingFailureReason =
  | "row_not_object"
  | "invalid_item_id"
  | "invalid_shop_id"
  | "missing_title"
  | "invalid_price"
  | "unsupported_currency";

export type ApifyMappingResult =
  | { ok: true; item: ShopeeCatalogItem }
  | { ok: false; reason: ApifyMappingFailureReason };

const NUMERIC_ID = /^\d+$/;

/** Accepts a positive integer number or a digit-only string; anything else is not a usable Shopee id. */
export function toShopeeId(raw: unknown): string | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? String(raw) : null;
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();

    return NUMERIC_ID.test(trimmed) && Number(trimmed) > 0 ? trimmed : null;
  }

  return null;
}

function optionalText(raw: unknown): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }

  const trimmed = raw.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

function optionalFiniteNumber(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
}

function optionalNonNegativeInteger(raw: unknown): number | undefined {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : undefined;
}

function resolveShopName(row: Record<string, unknown>, shopId: string): string {
  const nested = row.shop;
  const nestedName =
    nested !== null && typeof nested === "object" ? optionalText((nested as Record<string, unknown>).name) : undefined;

  return optionalText(row.shop_name) ?? nestedName ?? `Shopee Shop ${shopId}`;
}

export function mapApifyRowToShopeeCatalogItem(row: unknown): ApifyMappingResult {
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    return { ok: false, reason: "row_not_object" };
  }

  const record = row as Record<string, unknown>;

  const itemId = toShopeeId(record.item_id);

  if (itemId === null) {
    return { ok: false, reason: "invalid_item_id" };
  }

  const shopId = toShopeeId(record.shop_id);

  if (shopId === null) {
    return { ok: false, reason: "invalid_shop_id" };
  }

  const title = optionalText(record.name) ?? optionalText(record.title);

  if (title === undefined) {
    return { ok: false, reason: "missing_title" };
  }

  const currency = optionalText(record.currency);

  if (currency !== undefined && currency.toUpperCase() !== "MYR") {
    return { ok: false, reason: "unsupported_currency" };
  }

  const currentPrice = parseMyrAmount(record.price);

  if (!Number.isFinite(currentPrice) || currentPrice <= 0) {
    return { ok: false, reason: "invalid_price" };
  }

  const originalPrice = parseOptionalMyrAmount(record.original_price);

  return {
    ok: true,
    item: {
      itemId,
      shopId,
      title,
      shopName: resolveShopName(record, shopId),
      productUrl: optionalText(record.url),
      imageUrl: optionalText(record.image_url),
      currentPrice,
      // A garbled original price stays NaN-free: the pre-filter treats a non-finite value as "no original price".
      originalPrice: originalPrice !== undefined && Number.isFinite(originalPrice) ? originalPrice : undefined,
      rating: optionalFiniteNumber(record.rating),
      reviewCount: optionalNonNegativeInteger(record.rating_count),
      soldCount: optionalNonNegativeInteger(record.sold_count),
    },
  };
}

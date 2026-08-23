import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * DEVELOPMENT-ONLY smoke test for the trusted server-side Supabase client.
 *
 * Writes a full marketplace -> merchant -> product -> listing -> price_history
 * chain using `supabaseAdmin`, reads it back, then removes every record it
 * created. Nothing here is meant to survive the request.
 */

const MARKETPLACE_SLUG = "shopee";

const TEST_MERCHANT_EXTERNAL_ID = "hargaruntuh-dev-test-merchant";
const TEST_MERCHANT_NAME = "HargaRuntuh Development Test Merchant";
const TEST_MERCHANT_SLUG = "hargaruntuh-dev-test-merchant";

const TEST_PRODUCT_NAME = "HargaRuntuh Development Test Product";
const TEST_PRODUCT_SLUG = "hargaruntuh-dev-test-product";

const TEST_EXTERNAL_PRODUCT_ID = "hargaruntuh-dev-test-product";
const TEST_EXTERNAL_VARIANT_ID = "default";

const TEST_CURRENT_PRICE = 79.9;
const TEST_ORIGINAL_PRICE = 129.9;

/**
 * Deletes every record matching the exact development-test identifiers, in
 * foreign-key-safe order. Also clears leftovers from a previous failed run.
 */
async function removeTestData(): Promise<boolean> {
  try {
    const { data: listings, error: listingsError } = await supabaseAdmin
      .from("listings")
      .select("id")
      .eq("external_product_id", TEST_EXTERNAL_PRODUCT_ID)
      .eq("external_variant_id", TEST_EXTERNAL_VARIANT_ID);

    if (listingsError) {
      return false;
    }

    const listingIds: string[] = (listings ?? []).map(
      (row: { id: string }) => row.id
    );

    if (listingIds.length > 0) {
      const { error: priceHistoryError } = await supabaseAdmin
        .from("price_history")
        .delete()
        .in("listing_id", listingIds);

      if (priceHistoryError) {
        return false;
      }

      const { error: listingDeleteError } = await supabaseAdmin
        .from("listings")
        .delete()
        .in("id", listingIds);

      if (listingDeleteError) {
        return false;
      }
    }

    const { error: productSlugError } = await supabaseAdmin
      .from("products")
      .delete()
      .eq("slug", TEST_PRODUCT_SLUG);

    if (productSlugError) {
      return false;
    }

    const { error: productNameError } = await supabaseAdmin
      .from("products")
      .delete()
      .eq("name", TEST_PRODUCT_NAME);

    if (productNameError) {
      return false;
    }

    const { error: merchantError } = await supabaseAdmin
      .from("merchants")
      .delete()
      .eq("external_merchant_id", TEST_MERCHANT_EXTERNAL_ID);

    if (merchantError) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export async function POST() {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse("Not Found", { status: 404 });
  }

  let listingCreated = false;
  let priceHistoryCreated = false;
  let readBackVerified = false;
  let cleanupSuccessful = false;
  let failure: string | null = null;

  try {
    // Clear anything a previous failed run may have left behind.
    await removeTestData();

    const { data: marketplace, error: marketplaceError } = await supabaseAdmin
      .from("marketplaces")
      .select("id")
      .eq("slug", MARKETPLACE_SLUG)
      .maybeSingle();

    if (marketplaceError) {
      throw new Error(`Marketplace lookup failed: ${marketplaceError.message}`);
    }

    if (!marketplace) {
      throw new Error(`Marketplace "${MARKETPLACE_SLUG}" not found`);
    }

    const marketplaceId: string = marketplace.id;

    const { data: merchant, error: merchantError } = await supabaseAdmin
      .from("merchants")
      .insert({
        marketplace_id: marketplaceId,
        external_merchant_id: TEST_MERCHANT_EXTERNAL_ID,
        name: TEST_MERCHANT_NAME,
        slug: TEST_MERCHANT_SLUG,
        store_url: "https://example.com/dev-test-merchant",
        is_official: false,
      })
      .select("id")
      .single();

    if (merchantError || !merchant) {
      throw new Error(
        `Merchant insert failed: ${merchantError?.message ?? "no row returned"}`
      );
    }

    const { data: product, error: productError } = await supabaseAdmin
      .from("products")
      .insert({
        name: TEST_PRODUCT_NAME,
        slug: TEST_PRODUCT_SLUG,
        brand: "HargaRuntuh Dev",
        description:
          "Temporary record created by the development ingestion test.",
        image_url: "https://example.com/dev-test-product.jpg",
      })
      .select("id")
      .single();

    if (productError || !product) {
      throw new Error(
        `Product insert failed: ${productError?.message ?? "no row returned"}`
      );
    }

    const { data: listing, error: listingError } = await supabaseAdmin
      .from("listings")
      .insert({
        product_id: product.id,
        marketplace_id: marketplaceId,
        merchant_id: merchant.id,
        external_product_id: TEST_EXTERNAL_PRODUCT_ID,
        external_variant_id: TEST_EXTERNAL_VARIANT_ID,
        title: TEST_PRODUCT_NAME,
        current_price: TEST_CURRENT_PRICE,
        original_price: TEST_ORIGINAL_PRICE,
        currency: "MYR",
        product_url: "https://example.com/dev-test-listing",
        image_url: "https://example.com/dev-test-product.jpg",
        is_active: true,
      })
      .select("id")
      .single();

    if (listingError || !listing) {
      throw new Error(
        `Listing insert failed: ${listingError?.message ?? "no row returned"}`
      );
    }

    listingCreated = true;

    const listingId: string = listing.id;

    const { data: priceHistory, error: priceHistoryError } = await supabaseAdmin
      .from("price_history")
      .insert({
        listing_id: listingId,
        price: TEST_CURRENT_PRICE,
        original_price: TEST_ORIGINAL_PRICE,
      })
      .select("id")
      .single();

    if (priceHistoryError || !priceHistory) {
      const reason = priceHistoryError?.message ?? "no row returned";
      throw new Error(`Price history insert failed: ${reason}`);
    }

    priceHistoryCreated = true;

    // Read both records back through the admin client to prove the writes
    // actually landed, rather than trusting the insert responses alone.
    const { data: listingReadBack, error: listingReadBackError } =
      await supabaseAdmin
        .from("listings")
        .select("id, current_price, original_price, external_product_id")
        .eq("id", listingId)
        .maybeSingle();

    if (listingReadBackError) {
      throw new Error(
        `Listing read-back failed: ${listingReadBackError.message}`
      );
    }

    const { data: priceHistoryReadBack, error: priceHistoryReadBackError } =
      await supabaseAdmin
        .from("price_history")
        .select("id, price, original_price")
        .eq("listing_id", listingId);

    if (priceHistoryReadBackError) {
      throw new Error(
        `Price history read-back failed: ${priceHistoryReadBackError.message}`
      );
    }

    const listingMatches =
      listingReadBack !== null &&
      listingReadBack.external_product_id === TEST_EXTERNAL_PRODUCT_ID &&
      Number(listingReadBack.current_price) === TEST_CURRENT_PRICE &&
      Number(listingReadBack.original_price) === TEST_ORIGINAL_PRICE;

    const firstPriceHistory = (priceHistoryReadBack ?? [])[0];

    const priceHistoryMatches =
      firstPriceHistory !== undefined &&
      Number(firstPriceHistory.price) === TEST_CURRENT_PRICE &&
      Number(firstPriceHistory.original_price) === TEST_ORIGINAL_PRICE;

    readBackVerified = listingMatches && priceHistoryMatches;

    if (!readBackVerified) {
      throw new Error(
        "Read-back verification did not match the inserted values"
      );
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : "Unknown error";
  } finally {
    // Runs even when a step above threw, so no test rows are left behind.
    cleanupSuccessful = await removeTestData();
  }

  const success =
    failure === null &&
    listingCreated &&
    priceHistoryCreated &&
    readBackVerified &&
    cleanupSuccessful;

  return NextResponse.json(
    {
      success,
      marketplace: MARKETPLACE_SLUG,
      listingCreated,
      priceHistoryCreated,
      readBackVerified,
      cleanupSuccessful,
      ...(failure === null ? {} : { error: failure }),
    },
    { status: success ? 200 : 500 }
  );
}

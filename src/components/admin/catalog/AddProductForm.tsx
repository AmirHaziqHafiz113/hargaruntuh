"use client";

import { useActionState } from "react";

import { categories } from "@/config/categories";
import { realMarketplaces } from "@/config/marketplaces";
import { addProductAction } from "@/lib/admin/catalog/add-product-actions";
import { IDLE_ADD_PRODUCT_STATE } from "@/lib/admin/catalog/add-product-types";

const INPUT_CLASS = "h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900";
const LABEL_CLASS = "mb-1 block text-xs font-medium text-ink-500";

export function AddProductForm() {
  const [state, formAction, isPending] = useActionState(addProductAction, IDLE_ADD_PRODUCT_STATE);

  return (
    <form action={formAction} className="max-w-2xl space-y-4 rounded-xl border border-line bg-surface p-5">
      <p className="text-xs text-ink-500">
        For a Shopee URL, this reuses the exact same analysis pipeline as the dedicated{" "}
        <a href="/admin/sources/shopee" className="text-brand-600 hover:underline">
          Shopee intake
        </a>{" "}
        page — title/price are fetched automatically and the existing market comparison + DealJudge decide whether it
        qualifies as an active deal. For any other source, this stores factual product/listing data through the same
        shared boundary every ingestion path uses, but automated deal analysis isn&apos;t currently available for it.
        Nothing is ever published as a deal merely because it was added here.
      </p>

      <div>
        <label htmlFor="add-product-url" className={LABEL_CLASS}>
          Product URL *
        </label>
        <input id="add-product-url" name="productUrl" type="url" required placeholder="https://…" className={INPUT_CLASS} />
      </div>

      <div>
        <label htmlFor="add-product-title" className={LABEL_CLASS}>
          Title / Name (required only if not auto-extracted, e.g. non-Shopee sources)
        </label>
        <input id="add-product-title" name="title" type="text" className={INPUT_CLASS} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="add-product-price" className={LABEL_CLASS}>
            Current Price (MYR) — same fallback rule as Title
          </label>
          <input id="add-product-price" name="currentPrice" type="number" step="0.01" min="0.01" className={INPUT_CLASS} />
        </div>
        <div>
          <label htmlFor="add-product-reference-price" className={LABEL_CLASS}>
            Reference / Original Price (optional, fallback only)
          </label>
          <input id="add-product-reference-price" name="referencePrice" type="number" step="0.01" min="0" className={INPUT_CLASS} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="add-product-marketplace" className={LABEL_CLASS}>
            Retailer / Marketplace *
          </label>
          <select id="add-product-marketplace" name="marketplaceSlug" required defaultValue="" className={INPUT_CLASS}>
            <option value="" disabled>
              Select a source…
            </option>
            {realMarketplaces.map((marketplace) => (
              <option key={marketplace.id} value={marketplace.id}>
                {marketplace.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="add-product-category" className={LABEL_CLASS}>
            Category (optional)
          </label>
          <select id="add-product-category" name="categorySlug" defaultValue="" className={INPUT_CLASS}>
            <option value="">No category</option>
            {categories.map((category) => (
              <option key={category.slug} value={category.slug}>
                {category.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="add-product-merchant" className={LABEL_CLASS}>
          Seller / Merchant name (optional)
        </label>
        <input id="add-product-merchant" name="merchantName" type="text" className={INPUT_CLASS} />
      </div>

      <div>
        <label htmlFor="add-product-image" className={LABEL_CLASS}>
          Image URL (optional)
        </label>
        <input id="add-product-image" name="imageUrl" type="url" className={INPUT_CLASS} />
      </div>

      <div>
        <label htmlFor="add-product-affiliate" className={LABEL_CLASS}>
          Affiliate URL (optional)
        </label>
        <input id="add-product-affiliate" name="affiliateUrl" type="url" className={INPUT_CLASS} />
      </div>

      {state.status === "error" ? <p className="text-sm text-danger-600">{state.message}</p> : null}
      {state.status === "ok" ? <p className="text-sm text-save-700">{state.message}</p> : null}

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
      >
        {isPending ? "Saving..." : "Save Product"}
      </button>
    </form>
  );
}

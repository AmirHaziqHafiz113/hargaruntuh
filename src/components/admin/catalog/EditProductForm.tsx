"use client";

import { useActionState } from "react";

import { categories } from "@/config/categories";
import { updateListingUrlsAction, updateProductAction } from "@/lib/admin/catalog/update-product-actions";
import { IDLE_UPDATE_PRODUCT_STATE } from "@/lib/admin/catalog/update-product-types";
import type { AdminProductDetail } from "@/lib/admin/catalog/products";

const INPUT_CLASS = "h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900";
const LABEL_CLASS = "mb-1 block text-xs font-medium text-ink-500";

interface EditProductFormProps {
  product: AdminProductDetail;
}

function ListingUrlsForm({ listingId, marketplaceName, productUrl, affiliateUrl }: { listingId: string; marketplaceName: string; productUrl: string; affiliateUrl: string | null }) {
  const boundAction = updateListingUrlsAction.bind(null, listingId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_UPDATE_PRODUCT_STATE);

  return (
    <form action={formAction} className="space-y-3 rounded-lg border border-line/60 p-3">
      <p className="text-xs font-semibold text-ink-900">{marketplaceName} listing</p>
      <div>
        <label className={LABEL_CLASS}>Canonical Product URL</label>
        <input name="productUrl" type="url" required defaultValue={productUrl} className={INPUT_CLASS} />
      </div>
      <div>
        <label className={LABEL_CLASS}>Affiliate URL (optional)</label>
        <input name="affiliateUrl" type="url" defaultValue={affiliateUrl ?? ""} className={INPUT_CLASS} />
      </div>
      {state.status === "error" ? <p className="text-xs text-danger-600">{state.message}</p> : null}
      {state.status === "ok" ? <p className="text-xs text-save-700">{state.message}</p> : null}
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-3 text-xs font-semibold text-ink-700 hover:bg-canvas disabled:opacity-50"
      >
        {isPending ? "Saving..." : "Save Listing"}
      </button>
    </form>
  );
}

export function EditProductForm({ product }: EditProductFormProps) {
  const boundAction = updateProductAction.bind(null, product.productId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_UPDATE_PRODUCT_STATE);

  return (
    <div className="max-w-2xl space-y-6">
      <form action={formAction} className="space-y-4 rounded-xl border border-line bg-surface p-5">
        <p className="text-xs text-ink-500">
          Only safe factual/catalog fields are editable here. AI score, verified benchmark price, historical observed
          prices, and deal qualification reason are system-generated and never hand-edited.
        </p>

        <div>
          <label htmlFor="edit-product-name" className={LABEL_CLASS}>
            Product Name *
          </label>
          <input id="edit-product-name" name="name" type="text" required defaultValue={product.productName} className={INPUT_CLASS} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="edit-product-brand" className={LABEL_CLASS}>
              Brand
            </label>
            <input id="edit-product-brand" name="brand" type="text" defaultValue={product.brand ?? ""} className={INPUT_CLASS} />
          </div>
          <div>
            <label htmlFor="edit-product-category" className={LABEL_CLASS}>
              Category
            </label>
            <select id="edit-product-category" name="categorySlug" defaultValue={product.categorySlug ?? ""} className={INPUT_CLASS}>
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
          <label htmlFor="edit-product-image" className={LABEL_CLASS}>
            Image URL
          </label>
          <input id="edit-product-image" name="imageUrl" type="url" defaultValue={product.imageUrl ?? ""} className={INPUT_CLASS} />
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

      {product.listings.length > 0 ? (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-ink-900">Listings</h3>
          {product.listings.map((listing) => (
            <ListingUrlsForm
              key={listing.listingId}
              listingId={listing.listingId}
              marketplaceName={listing.marketplaceName}
              productUrl={listing.productUrl}
              affiliateUrl={listing.affiliateUrl}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

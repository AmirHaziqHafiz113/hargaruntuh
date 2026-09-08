import { notFound } from "next/navigation";
import type { Metadata } from "next";

import { EditProductForm } from "@/components/admin/catalog/EditProductForm";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { getAdminProductById } from "@/lib/admin/catalog/products";

export const metadata: Metadata = {
  title: "Edit Product",
  robots: { index: false, follow: false },
};

export default async function AdminEditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await getAdminProductById(id);

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "error") {
    return (
      <div className="space-y-6">
        <AdminPageHeader title="Edit Product" description="Could not load this product right now." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader title={`Edit — ${result.product.productName}`} description="Safe factual/catalog fields only." />
      <EditProductForm product={result.product} />
    </div>
  );
}

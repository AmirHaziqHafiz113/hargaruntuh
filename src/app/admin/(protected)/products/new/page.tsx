import type { Metadata } from "next";

import { AddProductForm } from "@/components/admin/catalog/AddProductForm";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";

export const metadata: Metadata = {
  title: "Add Product",
  robots: { index: false, follow: false },
};

export default function AdminAddProductPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Add Product"
        description="Manually add a product as factual data through the same shared ingestion boundary every source uses."
      />
      <AddProductForm />
    </div>
  );
}

"use client";

import { useState, useTransition } from "react";

import { mergeDuplicateProductsAction } from "@/lib/admin/catalog/duplicate-products-actions";

interface MergeDuplicateProductsButtonProps {
  survivorId: string;
  survivorName: string;
  loserId: string;
  loserName: string;
}

/**
 * Task section 13/14: "No automatic merge from this screen... Require
 * explicit confirmation." The survivor is always the product picked as
 * "Keep" below — the admin explicitly chooses which of the two rows
 * survives, this component never guesses.
 */
export function MergeDuplicateProductsButton({ survivorId, survivorName, loserId, loserName }: MergeDuplicateProductsButtonProps) {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ status: "ok" | "error"; message: string } | null>(null);

  if (result?.status === "ok") {
    return <p className="text-xs text-emerald-600">{result.message}</p>;
  }

  return (
    <div>
      <button
        type="button"
        disabled={isPending}
        onClick={() => {
          if (
            !window.confirm(
              `Merge "${loserName}" into "${survivorName}"?\n\nAll listings, price alerts, and click history under "${loserName}" move to "${survivorName}". "${loserName}" is archived (not deleted) and its data is preserved.`
            )
          ) {
            return;
          }

          startTransition(async () => {
            const response = await mergeDuplicateProductsAction(survivorId, loserId);

            setResult(response);
          });
        }}
        className="inline-flex h-8 items-center justify-center rounded-lg bg-brand-500 px-3 text-xs font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
      >
        {isPending ? "Merging..." : `Merge into "${survivorName}"`}
      </button>
      {result?.status === "error" ? <p className="mt-1 max-w-64 text-[11px] text-danger-600">{result.message}</p> : null}
    </div>
  );
}

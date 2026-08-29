"use server";

/**
 * The PUBLIC price-alert Server Actions — no `requireAdmin()` here: these
 * are meant to be called by any anonymous visitor. All real validation/
 * rate-limit-boundary/token/idempotency logic lives in src/alerts/service.ts
 * — this file only translates FormData into that layer's typed input and
 * its typed result back into UI-facing state. Both actions get the
 * framework's built-in Server Action CSRF protections (an encrypted,
 * per-deployment action reference the client cannot forge, plus Next's own
 * same-origin `Origin` header check) for free, simply by being real
 * `"use server"` functions bound to a `<form action={...}>` — the same
 * protection every other mutation in this codebase already relies on
 * (src/lib/auth/actions.ts, src/lib/admin/*\/actions.ts). Neither hand-rolls
 * a fetch()/API route, which would have to reimplement that itself.
 */

import { confirmPriceAlert, createOrRenewPriceAlert } from "@/alerts/service";
import type { PriceAlertTriggerMode } from "@/alerts/types";

import type { ConfirmAlertFormState, CreatePriceAlertFormState } from "./types";

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);

  return typeof value === "string" ? value : "";
}

export async function createPriceAlertAction(
  _prevState: CreatePriceAlertFormState,
  formData: FormData
): Promise<CreatePriceAlertFormState> {
  const email = readString(formData, "email");
  const productId = readString(formData, "productId");
  const triggerMode = readString(formData, "triggerMode") as PriceAlertTriggerMode;
  const targetPriceRaw = readString(formData, "targetPrice");
  // Written by TurnstileWidget (src/components/security/TurnstileWidget.tsx)
  // into a hidden input of this same name — see PriceAlertTrigger.tsx.
  // Empty whenever the widget never rendered (Turnstile not configured),
  // which is every environment today.
  const turnstileToken = readString(formData, "turnstileToken");

  const targetPrice = triggerMode === "target_price" ? Number(targetPriceRaw) : undefined;

  const result = await createOrRenewPriceAlert({
    email,
    productId,
    listingId: null,
    triggerMode,
    targetPrice,
    turnstileToken,
  });

  switch (result.status) {
    case "ok":
      return { status: "ok" };
    case "invalid":
      return { status: "error", message: result.reason };
    case "not_found":
      return { status: "error", message: "Product not found." };
    case "unavailable":
      return { status: "unavailable" };
    case "verification_failed":
      // Deliberately folded into the same generic "error" shape the UI
      // already renders inline (see PriceAlertTrigger.tsx) — never a
      // distinct FormState/UI variant, since "please complete the
      // verification and try again" needs no dedicated screen.
      return { status: "error", message: "Verification failed. Please try again." };
    case "error":
      return { status: "error", message: "Something went wrong. Please try again." };
  }
}

/**
 * The ONLY code path allowed to actually activate a price alert — called
 * exclusively from ConfirmAlertForm's submit
 * (src/components/products/ConfirmAlertForm.tsx), bound with the token the
 * same way admin per-row action buttons bind an id (`action.bind(null,
 * token)` — see e.g. src/components/admin/deals/DealActionButton.tsx for
 * the identical pattern). The GET page render
 * (src/app/(public)/alerts/confirm) never calls this — it only calls the
 * read-only checkConfirmationToken to decide whether to show this form at
 * all. Whatever value actually arrives here is independently re-validated
 * from scratch by confirmPriceAlert (fresh hash lookup, fresh
 * status/expiry check) — this action never assumes the bound token is
 * still the one the GET render saw, exactly like every other action in
 * this codebase never trusts a client-supplied value for authorization
 * without a fresh server-side re-check.
 */
export async function confirmPriceAlertFormAction(
  token: string,
  _prevState: ConfirmAlertFormState,
  _formData: FormData
): Promise<ConfirmAlertFormState> {
  const result = await confirmPriceAlert(token);

  switch (result.status) {
    case "confirmed":
      return { status: "confirmed" };
    case "invalid":
      return { status: "invalid" };
    case "error":
      return { status: "error" };
  }
}

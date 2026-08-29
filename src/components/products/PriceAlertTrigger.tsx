"use client";

import { useActionState, useState } from "react";

import { describeTargetPriceStatus } from "@/alerts/target-price";
import { TurnstileWidget } from "@/components/security/TurnstileWidget";
import type { Dictionary } from "@/i18n/get-dictionary";
import { createPriceAlertAction } from "@/lib/alerts/actions";
import { IDLE_CREATE_PRICE_ALERT_STATE } from "@/lib/alerts/types";
import { formatPrice } from "@/lib/format";

type TriggerMode = "target_price" | "any_price_drop" | "new_all_time_low";

interface PriceAlertTriggerProps {
  productId: string;
  currentPrice: number;
  siteName: string;
  dictionary: Dictionary["priceAlert"];
  /**
   * From src/alerts/delivery-config.ts's isPriceAlertDeliveryConfigured(),
   * read server-side and passed down — a client-side convenience only
   * (skips rendering a form the visitor would fill out for nothing). The
   * REAL gate is createPriceAlertAction's own independent check
   * (src/alerts/service.ts): never trust this prop as the actual boundary,
   * since a client value can't be trusted for that.
   */
  deliveryConfigured: boolean;
  /**
   * From src/security/turnstile/config.ts's getTurnstileSiteKey(), read
   * server-side and passed down — null in every environment today (see
   * that module's own doc). The Turnstile widget only renders, and is only
   * required before submit, when BOTH this AND deliveryConfigured are
   * truthy (task's own "use it initially for the Price Alert form only
   * when: price alert delivery configured AND Turnstile configured"). The
   * REAL gate is still createOrRenewPriceAlert's own independent
   * isTurnstileConfigured() + verify() check — never trust this prop as
   * the actual boundary.
   */
  turnstileSiteKey: string | null;
}

/**
 * The compact "Track Price" action on /products/[slug] — a small modal, not
 * a page redesign. Only ever creates a PRODUCT-level alert (no listing
 * picker in this UI): `listingId` is always null in the submitted form —
 * see src/alerts/lowest-price.ts for why that is a well-defined, honest
 * policy on its own (lowest active listing price), and this task's own
 * "start with product-level alerts" allowance for why a listing-specific
 * picker is not part of this phase's UI.
 *
 * Never promises instant notifications (dictionary.notInstantNote is always
 * shown) and never claims the alert is active — the success state
 * explicitly says to check email for a confirmation link, matching
 * src/alerts/service.ts's actual behavior (the alert stays
 * pending_confirmation until that link is used). The button/modal are
 * ALWAYS rendered, even when delivery isn't configured — this task's own
 * "do not remove the UI" requirement; an unconfigured environment instead
 * shows a factual "coming soon" state (dictionary.deliveryUnavailable*)
 * rather than pretending a confirmation email was sent.
 */
export function PriceAlertTrigger({
  productId,
  currentPrice,
  siteName,
  dictionary,
  deliveryConfigured,
  turnstileSiteKey,
}: PriceAlertTriggerProps) {
  const [open, setOpen] = useState(false);
  const [triggerMode, setTriggerMode] = useState<TriggerMode>("any_price_drop");
  const [targetPriceInput, setTargetPriceInput] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [state, formAction, isPending] = useActionState(createPriceAlertAction, IDLE_CREATE_PRICE_ALERT_STATE);

  const turnstileRequired = deliveryConfigured && turnstileSiteKey !== null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
      >
        {dictionary.triggerButton}
      </button>
    );
  }

  const targetPriceNumber = Number(targetPriceInput);
  const targetPriceIsUsable = triggerMode === "target_price" && Number.isFinite(targetPriceNumber) && targetPriceNumber > 0;
  const alreadyMet = targetPriceIsUsable && describeTargetPriceStatus(targetPriceNumber, currentPrice).alreadyMet;
  const isUnavailable = !deliveryConfigured || state.status === "unavailable";

  return (
    // bg-black, not a token: a modal scrim must stay dark in any theme —
    // see MobileFilterSheet's identical note on why ink-900 is wrong here.
    <div role="dialog" aria-modal="true" aria-label={dictionary.modalHeading} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-sm rounded-xl border border-line bg-elevated p-5 shadow-lg">
        {isUnavailable ? (
          <div>
            <h3 className="text-base font-bold text-ink-900">{dictionary.deliveryUnavailableHeading}</h3>
            <p className="mt-2 text-sm text-ink-700">{dictionary.deliveryUnavailableBody}</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="mt-4 inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
            >
              {dictionary.cancelButton}
            </button>
          </div>
        ) : state.status === "ok" ? (
          <div>
            <h3 className="text-base font-bold text-ink-900">{dictionary.successHeading}</h3>
            <p className="mt-2 text-sm text-ink-700">{dictionary.successBody}</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="mt-4 inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
            >
              {dictionary.cancelButton}
            </button>
          </div>
        ) : (
          <form action={formAction} className="space-y-3">
            <input type="hidden" name="productId" value={productId} />
            <input type="hidden" name="turnstileToken" value={turnstileToken} />

            <div>
              <h3 className="text-base font-bold text-ink-900">{dictionary.modalHeading}</h3>
              <p className="mt-1 text-xs text-ink-500">{dictionary.modalDescription.replace("{siteName}", siteName)}</p>
            </div>

            <div>
              <label htmlFor="price-alert-email" className="mb-1 block text-xs font-medium text-ink-500">
                {dictionary.emailLabel}
              </label>
              <input
                id="price-alert-email"
                name="email"
                type="email"
                required
                placeholder={dictionary.emailPlaceholder}
                className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
              />
            </div>

            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-xs font-medium text-ink-500">{dictionary.alertTypeLabel}</legend>

              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="radio"
                  name="triggerMode"
                  value="any_price_drop"
                  checked={triggerMode === "any_price_drop"}
                  onChange={() => setTriggerMode("any_price_drop")}
                />
                {dictionary.alertTypeAnyDrop}
              </label>

              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="radio"
                  name="triggerMode"
                  value="new_all_time_low"
                  checked={triggerMode === "new_all_time_low"}
                  onChange={() => setTriggerMode("new_all_time_low")}
                />
                {dictionary.alertTypeAllTimeLow}
              </label>

              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="radio"
                  name="triggerMode"
                  value="target_price"
                  checked={triggerMode === "target_price"}
                  onChange={() => setTriggerMode("target_price")}
                />
                {dictionary.alertTypeTargetPrice}
              </label>
            </fieldset>

            {triggerMode === "target_price" ? (
              <div>
                <label htmlFor="price-alert-target" className="mb-1 block text-xs font-medium text-ink-500">
                  {dictionary.targetPriceLabel}
                </label>
                <input
                  id="price-alert-target"
                  name="targetPrice"
                  type="number"
                  inputMode="decimal"
                  min={0.01}
                  step={0.01}
                  required
                  value={targetPriceInput}
                  onChange={(event) => setTargetPriceInput(event.target.value)}
                  placeholder={dictionary.targetPricePlaceholder}
                  className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
                />
                {alreadyMet ? (
                  <p className="mt-1 text-xs text-save-600">
                    {dictionary.targetPriceAlreadyMet
                      .replace("{targetPrice}", formatPrice(targetPriceNumber))
                      .replace("{currentPrice}", formatPrice(currentPrice))}
                  </p>
                ) : null}
              </div>
            ) : null}

            <p className="text-xs text-ink-400">{dictionary.notInstantNote}</p>

            {turnstileRequired && turnstileSiteKey !== null ? (
              <TurnstileWidget
                siteKey={turnstileSiteKey}
                onToken={setTurnstileToken}
                onExpire={() => setTurnstileToken("")}
              />
            ) : null}

            {state.status === "error" ? <p className="text-xs text-red-400">{state.message}</p> : null}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={isPending || (turnstileRequired && turnstileToken.length === 0)}
                className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
              >
                {isPending ? dictionary.submitPending : dictionary.submitButton}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
              >
                {dictionary.cancelButton}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** UI-facing state for the public price-alert creation form — see src/lib/alerts/actions.ts's createPriceAlertAction and src/components/products/PriceAlertTrigger.tsx. */
export type CreatePriceAlertFormState =
  | { status: "idle" }
  | { status: "ok" }
  | { status: "error"; message: string }
  /** No real email provider is configured yet (src/alerts/delivery-config.ts) — rendered as a factual "coming soon" state, never a fake success. */
  | { status: "unavailable" };
export const IDLE_CREATE_PRICE_ALERT_STATE: CreatePriceAlertFormState = { status: "idle" };

/**
 * UI-facing state for the explicit "Confirm price alert" POST — see
 * src/lib/alerts/actions.ts's confirmPriceAlertFormAction and
 * src/components/products/ConfirmAlertForm.tsx. `idle` is the "not yet
 * pressed" state the confirm page always starts in (a GET request never
 * produces `confirmed`/`invalid` here — only a real POST does).
 */
export type ConfirmAlertFormState =
  | { status: "idle" }
  | { status: "confirmed" }
  | { status: "invalid" }
  | { status: "error" };
export const IDLE_CONFIRM_ALERT_STATE: ConfirmAlertFormState = { status: "idle" };

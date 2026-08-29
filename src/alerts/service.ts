/**
 * Server-only price-alert creation/confirmation/unsubscribe service. Writes
 * `price_alerts` only — no other table touched, no external network call.
 * Uses `supabaseAdmin`: `price_alerts` has RLS enabled with NO public policy
 * at all (supabase/migrations/0014_price_alerts.sql — it holds an email
 * address, PII, and must never be directly reachable from a browser
 * client), so this is the only client that can read/write it. These
 * functions ARE the public entry points (called from a public Server Action
 * and public route handlers — see src/app/(public)/products/[slug] and
 * src/app/(public)/alerts/*) — unlike most other server-only modules in this
 * codebase, this one does NOT sit behind requireAdmin(); its own
 * validation/token/rate-limit-boundary logic IS the authorization model for
 * an anonymous visitor's own subscription.
 *
 * -----------------------------------------------------------------------------
 * Rate limiting — now wired to the generic public-actions boundary
 * -----------------------------------------------------------------------------
 * `checkAlertCreationRateLimit` below is the SAME boundary/call-site name
 * this module has always used, but its implementation now delegates to
 * src/security/public-actions/ — the generic PublicActionRateLimiter
 * interface plus the `price_alert_create` policy
 * (src/security/public-actions/policies.ts), rather than a hardcoded
 * always-true stub. The default implementation backing it
 * (InMemoryRateLimiter) is NOT production-ready on Cloudflare Workers (see
 * that class's own doc — every isolate has its own memory) — swapping in a
 * real Cloudflare-backed implementation later is a one-line change to
 * `defaultRateLimiter` below, nothing else in this module or any caller
 * needs to change.
 *
 * -----------------------------------------------------------------------------
 * Human verification (Turnstile) — foundation only, never live today
 * -----------------------------------------------------------------------------
 * `isTurnstileConfigured()` is checked immediately after the delivery gate,
 * for the same reason: TURNSTILE_SITE_KEY/TURNSTILE_SECRET_KEY are
 * deliberately never set anywhere in this codebase, so this always returns
 * `unavailable` today too — Turnstile's absence must never accidentally
 * enable alert creation once email delivery itself eventually IS
 * configured; both gates must hold, exactly the same AND the public UI
 * boundary uses to decide whether to even render the widget (see
 * PriceAlertTrigger.tsx / src/app/(public)/products/[slug]/page.tsx).
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { InMemoryRateLimiter } from "@/security/public-actions/in-memory-rate-limiter";
import { RATE_LIMIT_POLICIES } from "@/security/public-actions/policies";
import type { PublicActionRateLimiter } from "@/security/public-actions/rate-limiter";
import type { HumanVerificationProvider } from "@/security/public-actions/human-verification";
import { isTurnstileConfigured } from "@/security/turnstile/config";
import { CloudflareTurnstileProvider } from "@/security/turnstile/provider";

import { computeConfirmationExpiry } from "./confirmation";
import { isTokenConfirmable, isUnsubscribeTokenValid, shouldTransitionToUnsubscribed } from "./confirmation-decision";
import { decideAlertCreationAction } from "./creation-decision";
import { isPriceAlertDeliveryConfigured } from "./delivery-config";
import { isValidEmail, normalizeEmail } from "./email";
import { buildConfirmationNotification, DevNotificationSender, type NotificationSender } from "./notification";
import { validateTargetPrice } from "./target-price";
import { generateAlertToken, hashAlertToken } from "./tokens";
import { PRICE_ALERT_TRIGGER_MODES, type PriceAlertStatus, type PriceAlertTriggerMode } from "./types";

// -----------------------------------------------------------------------------
// Rate-limit boundary (see module doc)
// -----------------------------------------------------------------------------

export type RateLimitDecision = { allowed: true } | { allowed: false; reason: string };

const defaultRateLimiter: PublicActionRateLimiter = new InMemoryRateLimiter();

/** Keyed by normalized email (see RATE_LIMIT_POLICIES.price_alert_create's own doc for why email, not IP). */
export async function checkAlertCreationRateLimit(
  email: string,
  now: Date = new Date(),
  limiter: PublicActionRateLimiter = defaultRateLimiter
): Promise<RateLimitDecision> {
  const result = await limiter.checkAndConsume(
    { action: "price_alert_create", identifier: email, now },
    RATE_LIMIT_POLICIES.price_alert_create
  );

  return result.allowed ? { allowed: true } : { allowed: false, reason: result.reason ?? "rate_limited" };
}

// -----------------------------------------------------------------------------
// Creation flow
// -----------------------------------------------------------------------------

export interface CreatePriceAlertInput {
  email: string;
  productId: string;
  /** Null/undefined for a product-level alert (see src/alerts/lowest-price.ts). */
  listingId?: string | null;
  triggerMode: PriceAlertTriggerMode;
  /** Required (and validated) when triggerMode is "target_price"; must be absent otherwise. */
  targetPrice?: number | null;
  /**
   * The raw Turnstile token from the client widget, if one was rendered
   * (see PriceAlertTrigger.tsx — only rendered when delivery AND Turnstile
   * are both configured, which is never true today). Never persisted
   * anywhere by this module — verify() consumes it once and it is
   * discarded.
   */
  turnstileToken?: string | null;
}

/**
 * Deliberately the SAME result for "created a new alert", "renewed an
 * existing pending one", "an active/paused/triggered subscription already
 * covers this", AND "rate-limited" — this task's own "generic success
 * response whether email already exists or not" / "no user enumeration"
 * requirement. `invalid`/`not_found` are the only distinguishable failures,
 * and neither reveals anything about a SPECIFIC email address — they are
 * about the SUBMITTED FORM VALUES (a malformed price, a product that
 * doesn't exist), which the submitter already knows because they typed
 * them.
 */
export type CreatePriceAlertResult =
  | { status: "ok" }
  | { status: "invalid"; reason: string }
  | { status: "not_found" }
  /** No real email provider is configured (src/alerts/delivery-config.ts), OR Turnstile is not configured (src/security/turnstile/config.ts) — this task's own "do not create unusable pending alerts" / "display a factual coming-soon state" requirement. Checked FIRST, before any database write. */
  | { status: "unavailable" }
  /** The Turnstile challenge was missing, invalid, expired, or could not be verified — distinct from "unavailable" (the feature isn't live at all): here, the visitor attempted it and it did not pass. Reveals nothing about the submitted email/product. */
  | { status: "verification_failed" }
  | { status: "error" };

interface ProductAlertContext {
  productId: string;
  productName: string;
  productSlug: string;
  /** Null when listingId was requested but does not belong to this product / does not exist. */
  listingId: string | null;
}

async function loadProductContextForAlert(productId: string, listingId: string | null): Promise<ProductAlertContext | null> {
  try {
    const { data: product, error: productError } = await supabaseAdmin
      .from("products")
      .select("id, name, slug")
      .eq("id", productId)
      .maybeSingle();

    if (productError) {
      console.error("[alerts-service] product lookup failed:", productError.message);

      return null;
    }

    if (!product || !(product as { slug: string | null }).slug) {
      // No public slug means no valid Cheapskit destination URL — the same
      // requirement src/social/service.ts already enforces for social posts.
      return null;
    }

    const typedProduct = product as { id: string; name: string; slug: string };

    if (listingId === null) {
      return { productId: typedProduct.id, productName: typedProduct.name, productSlug: typedProduct.slug, listingId: null };
    }

    const { data: listing, error: listingError } = await supabaseAdmin
      .from("listings")
      .select("id")
      .eq("id", listingId)
      .eq("product_id", productId)
      .maybeSingle();

    if (listingError) {
      console.error("[alerts-service] listing lookup failed:", listingError.message);

      return null;
    }

    if (!listing) {
      // A listingId that does not belong to this product — refuse rather
      // than silently falling back to a product-level alert (that would
      // silently change what the visitor asked to track).
      return null;
    }

    return {
      productId: typedProduct.id,
      productName: typedProduct.name,
      productSlug: typedProduct.slug,
      listingId: (listing as { id: string }).id,
    };
  } catch (error) {
    console.error("[alerts-service] product context load threw:", error);

    return null;
  }
}

interface ExistingAlertRow {
  id: string;
  status: PriceAlertStatus;
}

async function findExistingAlert(
  email: string,
  productId: string,
  listingId: string | null,
  triggerMode: PriceAlertTriggerMode
): Promise<ExistingAlertRow | null> {
  try {
    let query = supabaseAdmin
      .from("price_alerts")
      .select("id, status")
      .eq("email", email)
      .eq("product_id", productId)
      .eq("trigger_mode", triggerMode);

    query = listingId === null ? query.is("listing_id", null) : query.eq("listing_id", listingId);

    const { data, error } = await query.maybeSingle();

    if (error) {
      console.error("[alerts-service] existing alert lookup failed:", error.message);

      return null;
    }

    return (data as ExistingAlertRow | null) ?? null;
  } catch (error) {
    console.error("[alerts-service] existing alert lookup threw:", error);

    return null;
  }
}

/**
 * Flow (this task's own numbered steps):
 *   validate email/product/listing/target -> fresh-load public product/
 *   listing -> create/update pending alert -> generate confirmation token ->
 *   prepare confirmation notification -> generic success result.
 *
 * The alert does NOT become active here — only confirmPriceAlert() below
 * does that. `sender` defaults to DevNotificationSender: this task
 * explicitly forbids sending real email, so nothing calls a real
 * implementation anywhere in this codebase today.
 */
export async function createOrRenewPriceAlert(
  input: CreatePriceAlertInput,
  sender: NotificationSender = new DevNotificationSender(),
  now: Date = new Date(),
  verifier: HumanVerificationProvider = new CloudflareTurnstileProvider()
): Promise<CreatePriceAlertResult> {
  // Checked FIRST, before any validation or database write — an alert
  // nobody could ever confirm (no confirmation email could be sent) must
  // never be written at all. See src/alerts/delivery-config.ts's own doc.
  if (!isPriceAlertDeliveryConfigured()) {
    return { status: "unavailable" };
  }

  // Same "checked before any validation or write" urgency as the delivery
  // gate above — see this function's own module doc on why Turnstile's
  // absence must never accidentally enable alert creation.
  if (!isTurnstileConfigured()) {
    return { status: "unavailable" };
  }

  const email = normalizeEmail(input.email);

  if (!isValidEmail(email)) {
    return { status: "invalid", reason: "Enter a valid email address." };
  }

  if (!(PRICE_ALERT_TRIGGER_MODES as readonly string[]).includes(input.triggerMode)) {
    return { status: "invalid", reason: "Unknown alert type." };
  }

  let targetPrice: number | null = null;

  if (input.triggerMode === "target_price") {
    const validated = validateTargetPrice(input.targetPrice ?? Number.NaN);

    if (!validated.ok) {
      return { status: "invalid", reason: validated.reason };
    }

    targetPrice = validated.targetPrice;
  } else if (input.targetPrice !== undefined && input.targetPrice !== null) {
    return { status: "invalid", reason: "A target price is only valid for the target-price alert type." };
  }

  // Turnstile verification occurs before the rate-limit check and before
  // any database write (task's own ordering: verify Turnstile -> rate-limit
  // check -> alert service). Reveals nothing about the submitted
  // email/product either way.
  const verification = await verifier.verify(input.turnstileToken, now);

  if (!verification.allowed) {
    return { status: "verification_failed" };
  }

  const rateLimit = await checkAlertCreationRateLimit(email, now);

  if (!rateLimit.allowed) {
    // Same generic "ok" as every other non-enumerable outcome — a
    // rate-limited visitor learns nothing about whether the email/product
    // combination already had an alert.
    return { status: "ok" };
  }

  const listingId = input.listingId ?? null;
  const context = await loadProductContextForAlert(input.productId, listingId);

  if (!context) {
    return { status: "not_found" };
  }

  const existing = await findExistingAlert(email, context.productId, context.listingId, input.triggerMode);

  const rawConfirmationToken = generateAlertToken();
  const confirmationHash = await hashAlertToken(rawConfirmationToken);
  const confirmationExpiresAt = computeConfirmationExpiry(now);

  const decision = decideAlertCreationAction(existing?.status ?? null);

  if (decision.mode === "reuse-active") {
    // An active/paused/triggered subscription already covers this exact
    // request — nothing to (re)confirm, and no new email is sent. Still the
    // same generic success shape.
    return { status: "ok" };
  }

  const write =
    decision.mode === "renew"
      ? await renewExistingAlert(existing as ExistingAlertRow, targetPrice, confirmationHash, confirmationExpiresAt, now)
      : await insertNewAlert(email, context, input.triggerMode, targetPrice, confirmationHash, confirmationExpiresAt, now);

  if (!write) {
    return { status: "error" };
  }

  await sender.send(buildConfirmationNotification({ toEmail: email, productName: context.productName, confirmationToken: rawConfirmationToken }));

  return { status: "ok" };
}

/** An alert already exists for this exact (email, product, listing, trigger_mode) and decideAlertCreationAction (src/alerts/creation-decision.ts) has already decided it should be renewed. */
async function renewExistingAlert(
  existing: ExistingAlertRow,
  targetPrice: number | null,
  confirmationHash: string,
  confirmationExpiresAt: string,
  now: Date
): Promise<"written" | false> {
  try {
    const { error } = await supabaseAdmin
      .from("price_alerts")
      .update({
        status: "pending_confirmation",
        target_price: targetPrice,
        confirmation_token_hash: confirmationHash,
        confirmation_expires_at: confirmationExpiresAt,
        confirmed_at: null,
        updated_at: now.toISOString(),
      })
      .eq("id", existing.id);

    if (error) {
      console.error("[alerts-service] renew failed:", error.message);

      return false;
    }

    return "written";
  } catch (error) {
    console.error("[alerts-service] renew threw:", error);

    return false;
  }
}

async function insertNewAlert(
  email: string,
  context: ProductAlertContext,
  triggerMode: PriceAlertTriggerMode,
  targetPrice: number | null,
  confirmationHash: string,
  confirmationExpiresAt: string,
  now: Date
): Promise<"written" | false> {
  try {
    // No unsubscribe token is minted here — price_alerts no longer has its
    // own unsubscribe_token_hash (this hardening pass moved it to
    // price_alert_events, one per actually-delivered notification, so an
    // older email's link never goes stale just because a newer one was
    // sent — see 0014_price_alerts.sql). Nothing needs to be unsubscribable
    // before the first notification is ever delivered: an unconfirmed
    // alert that the visitor changes their mind about is opted out simply
    // by never clicking the confirmation link.
    const { error } = await supabaseAdmin.from("price_alerts").insert({
      email,
      product_id: context.productId,
      listing_id: context.listingId,
      target_price: targetPrice,
      trigger_mode: triggerMode,
      status: "pending_confirmation",
      confirmation_token_hash: confirmationHash,
      confirmation_expires_at: confirmationExpiresAt,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    });

    if (error) {
      console.error("[alerts-service] insert failed:", error.message);

      return false;
    }

    return "written";
  } catch (error) {
    console.error("[alerts-service] insert threw:", error);

    return false;
  }
}

// -----------------------------------------------------------------------------
// Confirmation flow
// -----------------------------------------------------------------------------

/** Deliberately the SAME generic result for "token never existed", "token expired", and "token already used" — this task's own "generic invalid/expired response" / "do not leak email address unnecessarily" requirement. Only success is distinguishable. */
export type ConfirmPriceAlertResult = { status: "confirmed" } | { status: "invalid" } | { status: "error" };

/** The GET-page-safe result — deliberately narrower than ConfirmPriceAlertResult (no "confirmed" state exists here at all): this function NEVER mutates, so it can never report a confirmation having happened. */
export type CheckConfirmationTokenResult = { status: "valid" } | { status: "invalid" } | { status: "error" };

interface PendingConfirmationRow {
  id: string;
  status: string;
  confirmation_token_hash: string | null;
  confirmation_expires_at: string | null;
}

/**
 * Read-only. Hashes the raw token and looks it up (never a raw-token
 * comparison), re-verifies with a constant-time comparison as
 * defense-in-depth on top of the DB's own indexed equality (see
 * tokens.ts's own doc) — but issues NO write of any kind. Safe to call from
 * a GET request, including an automated email-security-scanner prefetch:
 * it can tell the page whether to show a "Confirm" button, but it can never
 * itself activate anything or consume the token. See confirmPriceAlert
 * below for the actual, POST-only mutation.
 */
const GLOBAL_BUDGET_IDENTIFIER = "global";

/**
 * A global (not per-visitor — see RATE_LIMIT_POLICIES.alert_confirm_attempt
 * /alert_unsubscribe_attempt's own doc for why: no visitor-identity signal
 * is captured anywhere in this codebase today) budget on token LOOKUP
 * attempts, checked BEFORE the real database lookup runs — every attempt
 * consumes one unit regardless of whether the token turns out valid or
 * invalid, the same standard "N requests per window" shape every rate
 * limiter in this codebase's own admin/social areas already uses.
 *
 * This IS shared with legitimate confirm/unsubscribe traffic, deliberately:
 * the alternative (consuming only on invalid attempts) can never actually
 * DENY a sustained brute-force campaign, only count it — a limiter that
 * never denies anything is not a rate limiter. The budget (30 attempts per
 * 5 minutes, site-wide) is sized generously enough that realistic
 * legitimate traffic on this site essentially never trips it — see
 * policies.ts's own reasoning; task's own "unsubscribe must always remain
 * accessible" is honored by that generosity, not by exempting valid
 * attempts from the count.
 *
 * Fails OPEN on its own error (limiter unavailable/throws): a
 * defense-in-depth check must never itself become the reason a legitimate
 * visitor's confirm/unsubscribe fails. Defense-in-depth on top of the
 * 256-bit token space (src/alerts/tokens.ts), not the primary defense —
 * that space alone already makes brute force computationally infeasible.
 */
async function checkTokenAttemptBudget(
  action: "alert_confirm_attempt" | "alert_unsubscribe_attempt",
  now: Date,
  limiter: PublicActionRateLimiter = defaultRateLimiter
): Promise<boolean> {
  try {
    const result = await limiter.checkAndConsume(
      { action, identifier: GLOBAL_BUDGET_IDENTIFIER, now },
      RATE_LIMIT_POLICIES[action]
    );

    return result.allowed;
  } catch (error) {
    console.error(`[alerts-service] token-attempt budget check threw (${action}):`, error);

    return true;
  }
}

async function loadConfirmableAlert(rawToken: string, now: Date): Promise<PendingConfirmationRow | null> {
  const hash = await hashAlertToken(rawToken);

  const { data, error } = await supabaseAdmin
    .from("price_alerts")
    .select("id, status, confirmation_token_hash, confirmation_expires_at")
    .eq("confirmation_token_hash", hash)
    .maybeSingle();

  if (error) {
    console.error("[alerts-service] confirmation lookup failed:", error.message);

    throw error;
  }

  if (!data) {
    return null;
  }

  const row = data as PendingConfirmationRow;

  const isValid = isTokenConfirmable(
    {
      status: row.status as PriceAlertStatus,
      storedTokenHash: row.confirmation_token_hash,
      suppliedTokenHash: hash,
      expiresAt: row.confirmation_expires_at,
    },
    now
  );

  return isValid ? row : null;
}

/**
 * GET-safe presentation check for /alerts/confirm — "validate enough to
 * render a generic confirmation page" per this task's own requirement, with
 * an explicit, structural guarantee this never mutates: there is no
 * `.update()` call anywhere in this function's call graph. An automated
 * email-security-scanner prefetch of the confirmation URL hitting this path
 * leaves the token exactly as usable as it was before the prefetch.
 */
export async function checkConfirmationToken(rawToken: string, now: Date = new Date()): Promise<CheckConfirmationTokenResult> {
  if (rawToken.length === 0) {
    return { status: "invalid" };
  }

  if (!(await checkTokenAttemptBudget("alert_confirm_attempt", now))) {
    // Same generic response as a genuinely unrecognized token — never
    // distinguishable from "rate limited" (see checkTokenAttemptBudget's
    // own doc).
    return { status: "invalid" };
  }

  try {
    const row = await loadConfirmableAlert(rawToken, now);

    return row === null ? { status: "invalid" } : { status: "valid" };
  } catch {
    return { status: "error" };
  }
}

/**
 * The ONLY function in this module allowed to activate an alert — called
 * exclusively from the explicit POST/Server Action a visitor triggers by
 * pressing "Confirm price alert" (src/lib/alerts/actions.ts), never from
 * the GET page render. Fresh-loads/revalidates status+expiry itself (never
 * trusts a page that may have rendered seconds or minutes ago), then on
 * success NULLS OUT the token hash — "the confirmation token should become
 * unusable after successful confirmation" — so a second POST with the same
 * token finds no match and gets the same generic `invalid` result: a stale
 * or repeated POST can never perform a second state change.
 */
export async function confirmPriceAlert(rawToken: string, now: Date = new Date()): Promise<ConfirmPriceAlertResult> {
  if (rawToken.length === 0) {
    return { status: "invalid" };
  }

  if (!(await checkTokenAttemptBudget("alert_confirm_attempt", now))) {
    return { status: "invalid" };
  }

  try {
    const row = await loadConfirmableAlert(rawToken, now);

    if (row === null) {
      return { status: "invalid" };
    }

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("price_alerts")
      .update({
        status: "active",
        confirmed_at: now.toISOString(),
        confirmation_token_hash: null,
        confirmation_expires_at: null,
        updated_at: now.toISOString(),
      })
      .eq("id", row.id)
      .eq("status", "pending_confirmation")
      .select("id");

    if (updateError) {
      console.error("[alerts-service] confirmation update failed:", updateError.message);

      return { status: "error" };
    }

    if (!updated || updated.length === 0) {
      // Lost a race with a concurrent confirm/unsubscribe of the same row —
      // safe to report as invalid rather than a false "confirmed".
      return { status: "invalid" };
    }

    return { status: "confirmed" };
  } catch (error) {
    console.error("[alerts-service] confirmation threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Unsubscribe flow
// -----------------------------------------------------------------------------

/** "unsubscribed" covers BOTH a fresh unsubscribe and a repeat visit to an already-unsubscribed alert — this task's own "safe repeated requests" requirement. Only a completely unrecognized token is `invalid`. */
export type UnsubscribePriceAlertResult = { status: "unsubscribed" } | { status: "invalid" } | { status: "error" };

interface UnsubscribeEventRow {
  alert_id: string;
  unsubscribe_token_hash: string;
}

/**
 * Looks up the EVENT (not the alert) owning `rawToken` — see
 * 0014_price_alerts.sql: every delivered notification mints its own,
 * never-rotated `price_alert_events.unsubscribe_token_hash`, so an older
 * email's link keeps matching an event row forever, even after a newer
 * notification (and its own different token, on its own different event
 * row) exists for the same alert. Whichever event the token belongs to,
 * this reads its `alert_id` internally and marks THAT alert unsubscribed —
 * the alert id itself is never present in the emailed URL, only the opaque
 * per-event token.
 */
export async function unsubscribePriceAlert(rawToken: string, now: Date = new Date()): Promise<UnsubscribePriceAlertResult> {
  if (rawToken.length === 0) {
    return { status: "invalid" };
  }

  if (!(await checkTokenAttemptBudget("alert_unsubscribe_attempt", now))) {
    return { status: "invalid" };
  }

  try {
    const hash = await hashAlertToken(rawToken);

    const { data, error } = await supabaseAdmin
      .from("price_alert_events")
      .select("alert_id, unsubscribe_token_hash")
      .eq("unsubscribe_token_hash", hash)
      .maybeSingle();

    if (error) {
      console.error("[alerts-service] unsubscribe lookup failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "invalid" };
    }

    const event = data as UnsubscribeEventRow;

    if (!isUnsubscribeTokenValid(event.unsubscribe_token_hash, hash)) {
      return { status: "invalid" };
    }

    const { data: alert, error: alertError } = await supabaseAdmin
      .from("price_alerts")
      .select("id, status")
      .eq("id", event.alert_id)
      .maybeSingle();

    if (alertError) {
      console.error("[alerts-service] unsubscribe alert lookup failed:", alertError.message);

      return { status: "error" };
    }

    if (!alert) {
      // The event's parent alert row is gone — should not happen (alert_id
      // is `on delete cascade`, so the event itself would already be gone
      // too), but never surface a false "unsubscribed" for a row that
      // can't be found.
      return { status: "invalid" };
    }

    if (!shouldTransitionToUnsubscribed((alert as { status: PriceAlertStatus }).status)) {
      // Already unsubscribed — safe no-op, same success shape as a fresh unsubscribe.
      return { status: "unsubscribed" };
    }

    const { error: updateError } = await supabaseAdmin
      .from("price_alerts")
      .update({ status: "unsubscribed", updated_at: now.toISOString() })
      .eq("id", event.alert_id);

    if (updateError) {
      console.error("[alerts-service] unsubscribe update failed:", updateError.message);

      return { status: "error" };
    }

    return { status: "unsubscribed" };
  } catch (error) {
    console.error("[alerts-service] unsubscribe threw:", error);

    return { status: "error" };
  }
}

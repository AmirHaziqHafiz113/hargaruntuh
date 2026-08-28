/**
 * Server-only price-alert TRIGGER evaluation for one listing. Reads
 * `price_alerts`/`listings`/`products`/`price_history`, writes
 * `price_alerts` (last_triggered_at/status) and `price_alert_events`
 * (the notification queue — see supabase/migrations/0014_price_alerts.sql).
 * No external network call — notifications go through the injected
 * `NotificationSender`, which defaults to `DevNotificationSender`
 * (src/alerts/notification.ts): this task explicitly forbids sending real
 * email, so nothing calls a real implementation anywhere in this codebase
 * today.
 *
 * -----------------------------------------------------------------------------
 * NOT wired into production ingestion — see this task's own explicit
 * "do not activate alert evaluation in production yet" / "do not wire it
 * into production ingestion if there is any risk of sending/triggering real
 * alerts yet" instructions.
 * -----------------------------------------------------------------------------
 * The intended future hook is documented, not connected:
 *
 *   successful ingestion -> price changed -> deal evaluation -> price alert evaluation
 *
 * Concretely: src/deals/evaluate.ts's evaluateListing() already loops over
 * every active listing once per ingestion pass and already knows the
 * listing's id and current price at that point — a future change would call
 * `evaluatePriceAlertsForListing(listing.listingId)` from inside that loop,
 * right after upsertQualifyingDeal()/expireDeal() settle the listing's deal
 * state (see that file for the exact call site this would slot into). This
 * task deliberately does NOT make that edit: nothing in src/deals/evaluate.ts
 * is touched, so no alert can be triggered by ANY current code path,
 * including production ingestion. Wiring it in later is intentionally a
 * ONE-LINE addition (a single function call from an already-existing loop),
 * not a redesign of either system.
 *
 * Also deliberately NOT a blind poll: this function only ever runs for a
 * SPECIFIC listing, and only ever runs when something (eventually, the
 * ingestion loop above) decides that listing's price may have changed —
 * never "scan every alert every 5 minutes" (this task's own instruction).
 *
 * -----------------------------------------------------------------------------
 * Product-level evaluation — the canonical calculation (hardening pass)
 * -----------------------------------------------------------------------------
 * A product-level alert is evaluated against the TRUE canonical product
 * price history — the lowest price across every currently-active listing at
 * each point in time, reconstructed by src/alerts/canonical-price-history.ts
 * from every one of those listings' own price_history, never one listing's
 * series in isolation. See that module's own doc for the exact algorithm and
 * for the documented inactive-listing rule (a delisted listing's history
 * stops contributing to the canonical series once it goes inactive; its
 * past low is never claimed as a still-reachable price).
 *
 * Still only computed when the LISTING BEING EVALUATED is the product's
 * current cheapest (`isCheapestListing` below) — a price change on a
 * listing that is not, and does not become, the cheapest cannot move the
 * canonical minimum at all, so this function skips the (comparatively
 * expensive, multi-listing) product-level computation entirely in that
 * case, exactly as before.
 *
 * Every product-level trigger event is anchored
 * (`price_alert_events.listing_id`/`price_history_id`) to the SPECIFIC
 * listing observation that canonical-price-history.ts identifies as having
 * actually caused the canonical minimum to reach its current value — never
 * to "whichever listing happened to be passed into this function call". This
 * is what keeps the (alert_id, price_history_id) idempotency index correct:
 * a second listing's irrelevant price move can never produce a "different"
 * event for the same canonical state, because it was never the state's
 * cause in the first place (see canonical-price-history.ts's own doc).
 */

import "server-only";

import { loadRecentPriceHistory } from "@/deals/repository";
import { supabaseAdmin } from "@/lib/supabase-admin";

import {
  deriveCanonicalProductPriceStates,
  deriveProductPriceStateContext,
  type ListingPriceObservation,
} from "./canonical-price-history";
import { evaluatePriceAlert } from "./evaluation";
import { selectLowestActiveListingPrice } from "./lowest-price";
import { DevNotificationSender, buildTriggerNotification, type NotificationSender } from "./notification";
import { derivePriceStateContext } from "./price-history-context";
import { generateAlertToken, hashAlertToken } from "./tokens";
import type { PriceAlertTriggerMode } from "./types";

interface ActiveAlertRow {
  id: string;
  email: string;
  trigger_mode: PriceAlertTriggerMode;
  target_price: number | null;
  listing_id: string | null;
}

interface ListingProductRow {
  id: string;
  current_price: number;
  product_id: string;
  product_name: string;
  product_slug: string | null;
}

/** The specific (listing, price_history row) an event is anchored to — see the module doc on why this is never assumed to be "the listing currently being evaluated". */
interface EventAnchor {
  listingId: string;
  priceHistoryId: number;
}

async function loadListingProductContext(listingId: string): Promise<ListingProductRow | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("listings")
      .select("id, current_price, product_id, product:products!inner ( name, slug )")
      .eq("id", listingId)
      .maybeSingle();

    if (error) {
      console.error("[alerts-evaluate] listing lookup failed:", error.message);

      return null;
    }

    if (!data) {
      return null;
    }

    const row = data as unknown as {
      id: string;
      current_price: number | string;
      product_id: string;
      product: { name: string; slug: string | null } | null;
    };

    return {
      id: row.id,
      current_price: Number(row.current_price),
      product_id: row.product_id,
      product_name: row.product?.name ?? "",
      product_slug: row.product?.slug ?? null,
    };
  } catch (error) {
    console.error("[alerts-evaluate] listing lookup threw:", error);

    return null;
  }
}

async function loadActiveListingPricesForProduct(productId: string): Promise<Array<{ listingId: string; currentPrice: number }>> {
  try {
    const { data, error } = await supabaseAdmin
      .from("listings")
      .select("id, current_price")
      .eq("product_id", productId)
      .eq("is_active", true);

    if (error) {
      console.error("[alerts-evaluate] active listings load failed:", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string; current_price: number | string }>).map((row) => ({
      listingId: row.id,
      currentPrice: Number(row.current_price),
    }));
  } catch (error) {
    console.error("[alerts-evaluate] active listings load threw:", error);

    return [];
  }
}

interface ActiveAlertsSplit {
  listingSpecific: ActiveAlertRow[];
  productLevel: ActiveAlertRow[];
}

/** Split, not merged: the two groups need DIFFERENT price contexts below (one listing's history vs. the full canonical product series). */
async function loadActiveAlertsSplit(productId: string, listingId: string, includeProductLevel: boolean): Promise<ActiveAlertsSplit> {
  const select = "id, email, trigger_mode, target_price, listing_id";

  try {
    const [listingSpecific, productLevel] = await Promise.all([
      supabaseAdmin.from("price_alerts").select(select).eq("listing_id", listingId).eq("status", "active"),
      includeProductLevel
        ? supabaseAdmin.from("price_alerts").select(select).eq("product_id", productId).is("listing_id", null).eq("status", "active")
        : Promise.resolve({ data: [] as ActiveAlertRow[], error: null }),
    ]);

    if (listingSpecific.error) {
      console.error("[alerts-evaluate] listing-specific alert load failed:", listingSpecific.error.message);
    }

    if (productLevel.error) {
      console.error("[alerts-evaluate] product-level alert load failed:", productLevel.error.message);
    }

    return {
      listingSpecific: (listingSpecific.data ?? []) as ActiveAlertRow[],
      productLevel: (productLevel.data ?? []) as ActiveAlertRow[],
    };
  } catch (error) {
    console.error("[alerts-evaluate] active alert load threw:", error);

    return { listingSpecific: [], productLevel: [] };
  }
}

/** Combined, listing-tagged price history for every listing in `listingIds` — one query per listing (the same bounded `loadRecentPriceHistory` every other caller in this codebase already uses), run in parallel. A product realistically has a handful of listings, never hundreds, so this stays cheap. */
async function loadCombinedPriceHistory(listingIds: readonly string[]): Promise<ListingPriceObservation[]> {
  const perListing = await Promise.all(
    listingIds.map(async (listingId) => {
      const observations = await loadRecentPriceHistory(listingId);

      return observations.map((observation) => ({
        listingId,
        price: observation.price,
        observedAt: observation.observedAt,
        observationId: observation.id,
      }));
    })
  );

  return perListing.flat();
}

export interface EvaluatePriceAlertsForListingResult {
  listingId: string;
  alertsEvaluated: number;
  triggered: number;
  skipped: number;
  errors: number;
}

/**
 * The one entry point (see the module doc for the un-wired scheduler/
 * ingestion hook). Steps, per this task's own numbered spec:
 *   1. load active alerts for listing/product (split by kind — see above)
 *   2. load the required price context efficiently (one price_history read
 *      per DISTINCT listing actually relevant to this call, never per alert)
 *   3. evaluate each alert (src/alerts/evaluation.ts, pure)
 *   4. create a price_alert_events row for each genuine trigger
 *   5. update last_triggered_at/status per src/alerts/lifecycle.ts's policy
 *   6. avoid duplicate notifications for the same price state — the
 *      (alert_id, price_history_id) unique index does this at the database
 *      level; a conflict there is treated as "already recorded, not an
 *      error" (see recordTriggerAndNotify's isUniqueViolation branch below).
 */
export async function evaluatePriceAlertsForListing(
  listingId: string,
  sender: NotificationSender = new DevNotificationSender(),
  now: Date = new Date()
): Promise<EvaluatePriceAlertsForListingResult> {
  const empty: EvaluatePriceAlertsForListingResult = { listingId, alertsEvaluated: 0, triggered: 0, skipped: 0, errors: 0 };

  const listing = await loadListingProductContext(listingId);

  if (!listing || !listing.product_slug) {
    return empty;
  }

  const productListings = await loadActiveListingPricesForProduct(listing.product_id);
  const cheapest = selectLowestActiveListingPrice(productListings);
  const isCheapestListing = cheapest !== null && cheapest.listingId === listingId;

  const { listingSpecific, productLevel } = await loadActiveAlertsSplit(listing.product_id, listingId, isCheapestListing);

  if (listingSpecific.length === 0 && productLevel.length === 0) {
    return empty;
  }

  let triggered = 0;
  let skipped = 0;
  let errors = 0;

  if (listingSpecific.length > 0) {
    const observations = await loadRecentPriceHistory(listingId);
    const currentPrice = listing.current_price;
    const priceState = derivePriceStateContext(observations, currentPrice);
    const anchorObservation = observations[0] ?? null;

    for (const alert of listingSpecific) {
      const verdict = evaluatePriceAlert(
        { triggerMode: alert.trigger_mode, targetPrice: alert.target_price },
        { currentPrice, previousDistinctPrice: priceState.previousDistinctPrice, priorAllTimeLow: priceState.priorAllTimeLow }
      );

      if (!verdict.triggered) {
        skipped += 1;

        continue;
      }

      if (anchorObservation === null) {
        // No price_history row exists yet to anchor an event to — see the
        // idempotency requirement on price_alert_events. Skipped, not an
        // error: nothing to anchor to yet.
        skipped += 1;

        continue;
      }

      const outcome = await recordTriggerAndNotify(
        alert,
        listing,
        { listingId, priceHistoryId: anchorObservation.id },
        currentPrice,
        verdict,
        sender,
        now
      );

      if (outcome === "error") {
        errors += 1;
      } else {
        triggered += 1;
      }
    }
  }

  if (isCheapestListing && cheapest !== null && productLevel.length > 0) {
    const activeListingIds = productListings.map((entry) => entry.listingId);
    const combinedObservations = await loadCombinedPriceHistory(activeListingIds);
    const states = deriveCanonicalProductPriceStates(combinedObservations);
    const currentPrice = cheapest.currentPrice;
    const productPriceState = deriveProductPriceStateContext(states, currentPrice);

    for (const alert of productLevel) {
      const verdict = evaluatePriceAlert(
        { triggerMode: alert.trigger_mode, targetPrice: alert.target_price },
        {
          currentPrice,
          previousDistinctPrice: productPriceState.previousDistinctPrice,
          priorAllTimeLow: productPriceState.priorAllTimeLow,
        }
      );

      if (!verdict.triggered) {
        skipped += 1;

        continue;
      }

      if (productPriceState.currentStateAnchor === null) {
        // The canonical series doesn't (yet) agree with the live current
        // price — cannot trust it enough to anchor an event. Same rule as
        // the listing-specific branch above, and the same
        // "distrust stale history" rule canonical-price-history.ts documents.
        skipped += 1;

        continue;
      }

      const outcome = await recordTriggerAndNotify(
        alert,
        listing,
        {
          listingId: productPriceState.currentStateAnchor.listingId,
          priceHistoryId: productPriceState.currentStateAnchor.observationId,
        },
        currentPrice,
        verdict,
        sender,
        now
      );

      if (outcome === "error") {
        errors += 1;
      } else {
        triggered += 1;
      }
    }
  }

  return { listingId, alertsEvaluated: listingSpecific.length + productLevel.length, triggered, skipped, errors };
}

type TriggerOutcome = "recorded" | "duplicate" | "error";

const EVENT_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === EVENT_UNIQUE_VIOLATION;
}

/**
 * `listing` supplies the notification's product identity (name/slug) —
 * always the product being evaluated, regardless of which specific listing
 * `anchor` names. `anchor` supplies the event row's own listing_id/
 * price_history_id — see the module doc for why these are deliberately
 * decoupled for product-level alerts.
 */
async function recordTriggerAndNotify(
  alert: ActiveAlertRow,
  listing: ListingProductRow,
  anchor: EventAnchor,
  currentPrice: number,
  verdict: { eventType: PriceAlertTriggerMode },
  sender: NotificationSender,
  now: Date
): Promise<TriggerOutcome> {
  try {
    const { data: insertedEvent, error: insertError } = await supabaseAdmin
      .from("price_alert_events")
      .insert({
        alert_id: alert.id,
        listing_id: anchor.listingId,
        price_history_id: anchor.priceHistoryId,
        observed_price: currentPrice,
        event_type: verdict.eventType,
        status: "pending",
      })
      .select("id")
      .single();

    if (insertError) {
      if (isUniqueViolation(insertError)) {
        // Already recorded for this exact (alert, price observation) pair —
        // this task's own duplicate-notification guard. Not an error.
        return "duplicate";
      }

      console.error("[alerts-evaluate] event insert failed:", insertError.message);

      return "error";
    }

    const eventId = (insertedEvent as { id: number }).id;

    const isOneShot = alert.trigger_mode === "target_price";
    const { error: updateError } = await supabaseAdmin
      .from("price_alerts")
      .update({
        last_triggered_at: now.toISOString(),
        status: isOneShot ? "triggered" : "active",
        updated_at: now.toISOString(),
      })
      .eq("id", alert.id);

    if (updateError) {
      console.error("[alerts-evaluate] alert status update failed:", updateError.message);
    }

    // Each EVENT gets its own, permanent, never-rotated unsubscribe token —
    // see 0014_price_alerts.sql's price_alert_events.unsubscribe_token_hash
    // comment for why this is what keeps an older email's unsubscribe link
    // valid even after a newer notification (and its own, different token)
    // exists for the same alert.
    const rawUnsubscribeToken = generateAlertToken();
    const unsubscribeHash = await hashAlertToken(rawUnsubscribeToken);

    const message = listing.product_slug
      ? buildTriggerNotification({
          toEmail: alert.email,
          productName: listing.product_name,
          productSlug: listing.product_slug,
          currentPrice,
          targetPrice: alert.target_price,
          eventType: verdict.eventType,
          unsubscribeToken: rawUnsubscribeToken,
        })
      : null;
    const sendResult = message ? await sender.send(message) : { status: "failed" as const };

    const { error: eventStatusError } = await supabaseAdmin
      .from("price_alert_events")
      .update({ status: sendResult.status, unsubscribe_token_hash: unsubscribeHash })
      .eq("id", eventId);

    if (eventStatusError) {
      console.error("[alerts-evaluate] event status update failed:", eventStatusError.message);
    }

    return "recorded";
  } catch (error) {
    console.error("[alerts-evaluate] trigger recording threw:", error);

    return "error";
  }
}

/**
 * Sequential bulk Shopee affiliate-link queue — the queue's actual state
 * and control logic, deliberately a PLAIN, FRAMEWORK-FREE module (no React
 * import at all). useShopeeQueue.ts is a thin hook wrapper around one
 * instance of this controller.
 *
 * -----------------------------------------------------------------------------
 * Production bug fix: "Total 1, Pending 1, Processing 0 — nothing happens"
 * -----------------------------------------------------------------------------
 * The previous design kept queue items in React `useState`, and mirrored
 * them into a `useRef` via a SEPARATE `useEffect(() => { itemsRef.current =
 * items }, [items])` purely so the imperative run-loop could read the
 * "latest" items without a stale closure. That ref sync only happens on a
 * LATER render/commit — but "paste links, click Process" called `enqueue()`
 * (schedules a `setItems` update) immediately followed, in the SAME
 * synchronous event handler, by `start()` (which read `itemsRef.current`
 * right away). At that exact moment the sync effect had not run yet, so the
 * run loop saw the OLD (empty) items array, found nothing PENDING, and
 * exited immediately — before React ever committed the new item. Nothing
 * was left to start it again: the item sat as PENDING forever with
 * `processing: 0`, exactly the reported bug.
 *
 * The fix here is architectural, not a timing patch: this controller keeps
 * its OWN state in a plain closure variable (`state`), completely outside
 * React's render/commit cycle. Every mutation (`setState`) updates that
 * variable SYNCHRONOUSLY and notifies subscribers immediately — there is no
 * second copy, no ref, no effect-based sync, and therefore no tick where
 * "the queue was just updated" and "the runner can see it" disagree.
 * `processLinks()` enqueues items and kicks off the run loop in the same
 * synchronous continuation, reading `state.items` directly.
 */

import { extractCapturedResult } from "./select-display-result";
import type { CapturedShopeeFacts, ShopeeCaptureFailureReason, ShopeeCaptureState } from "./useShopeeCapture";
import type { ShopeeIntakeActionState } from "@/lib/admin/shopee/types";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

export const MAX_QUEUE_ITEMS = 50;
export const MAX_ITEM_RETRIES = 2;

export type ShopeeQueueItemStatus =
  | "PENDING"
  | "RESOLVING"
  | "CAPTURING"
  | "ANALYZING"
  | "PUBLISHED"
  | "REJECTED"
  | "FAILED"
  | "LOGIN_REQUIRED"
  | "DUPLICATE";

export interface ShopeeQueueItem {
  id: string;
  affiliateUrl: string;
  status: ShopeeQueueItemStatus;
  title?: string;
  currentPrice?: number;
  verdict?: string;
  score?: number;
  error?: string;
  retryCount: number;
  shopId?: string;
  itemId?: string;
  /** Set only when status === "DUPLICATE" — the earlier item in this same batch whose outcome stands instead. */
  duplicateOfId?: string;
}

// -----------------------------------------------------------------------------
// Pure logic — tested directly, no rendering, no controller instance needed.
// -----------------------------------------------------------------------------

export interface ParsedQueueInput {
  urls: string[];
  blankLinesIgnored: number;
  duplicatesRemoved: number;
  /** True when more than MAX_QUEUE_ITEMS distinct, non-blank URLs were pasted — only the first MAX_QUEUE_ITEMS are kept. */
  truncated: boolean;
}

/**
 * N pasted lines -> N queue entries. Blank lines ignored. Exact duplicate
 * lines deduped. Bounded at MAX_QUEUE_ITEMS. Every URL is only ever
 * whitespace-trimmed at the LINE level — never parsed, rewritten, or
 * stripped of query/tracking parameters, so the exact affiliate URL reaches
 * listings.affiliate_url unchanged.
 */
export function parseQueueInput(rawText: string): ParsedQueueInput {
  const lines = rawText.split(/\r?\n/).map((line) => line.trim());
  const nonBlank = lines.filter((line) => line.length > 0);
  const blankLinesIgnored = lines.length - nonBlank.length;

  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const line of nonBlank) {
    if (!seen.has(line)) {
      seen.add(line);
      deduped.push(line);
    }
  }

  const duplicatesRemoved = nonBlank.length - deduped.length;
  const truncated = deduped.length > MAX_QUEUE_ITEMS;
  const urls = truncated ? deduped.slice(0, MAX_QUEUE_ITEMS) : deduped;

  return { urls, blankLinesIgnored, duplicatesRemoved, truncated };
}

export function buildQueueItems(urls: string[], makeId: (url: string, index: number) => string = defaultQueueItemId): ShopeeQueueItem[] {
  return urls.map((affiliateUrl, index) => ({
    id: makeId(affiliateUrl, index),
    affiliateUrl,
    status: "PENDING",
    retryCount: 0,
  }));
}

function defaultQueueItemId(_url: string, index: number): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `queue-item-${index}-${Date.now()}`;
}

/** At most one PENDING item is ever selected, and never while paused — this is the entire "concurrency never exceeds 1" / pause guarantee, enforced by construction rather than a lock. */
export function selectNextQueueItem(items: ShopeeQueueItem[], paused: boolean): ShopeeQueueItem | null {
  if (paused) {
    return null;
  }

  return items.find((item) => item.status === "PENDING") ?? null;
}

/** Only a genuinely transient failure is retried, and only up to MAX_ITEM_RETRIES times. */
export function shouldRetryTransientFailure(retryCount: number): boolean {
  return retryCount < MAX_ITEM_RETRIES;
}

/**
 * Once an item's shopId/itemId is known, find an EARLIER item in the same
 * batch with the same identity (never a later, not-yet-processed one —
 * duplicate detection only ever looks backward at already-resolved items).
 * Never matches an item that is itself already marked DUPLICATE — a
 * duplicate always points at the original, never chains.
 */
export function findEarlierDuplicate(items: ShopeeQueueItem[], shopId: string, itemId: string, currentItemId: string): ShopeeQueueItem | null {
  return (
    items.find(
      (item) => item.id !== currentItemId && item.status !== "DUPLICATE" && item.shopId === shopId && item.itemId === itemId
    ) ?? null
  );
}

export interface ResultClassification {
  status: Exclude<ShopeeQueueItemStatus, "PENDING" | "RESOLVING" | "CAPTURING" | "ANALYZING" | "DUPLICATE"> | "TRANSIENT";
  verdict?: string;
  score?: number;
  error?: string;
}

/**
 * STRONG_DEAL/ALREADY_EXISTS reuse the existing publication pipeline
 * verbatim (nothing here decides publication — it already happened, or
 * didn't, inside analyzeShopeeAffiliateLink/runShopeeDealPipeline by the
 * time this function ever sees a result). This only maps that
 * ALREADY-DECIDED outcome onto a queue-display status.
 */
export function classifyAnalysisResult(result: AnalyzeShopeeLinkResult): ResultClassification {
  if (result.status === "STRONG_DEAL" || result.status === "ALREADY_EXISTS") {
    return { status: "PUBLISHED", verdict: result.status, score: "score" in result ? result.score : undefined };
  }

  if (
    result.status === "NOT_A_DEAL" ||
    result.status === "MARKET_BENCHMARK_UNAVAILABLE" ||
    result.status === "WATCH" ||
    result.status === "IGNORE"
  ) {
    return { status: "REJECTED", verdict: result.status, score: "score" in result ? result.score : undefined };
  }

  if (result.status === "RESOLUTION_FAILED") {
    return { status: "TRANSIENT", error: result.reason };
  }

  // INVALID_URL, NOT_SHOPEE, AI_UNAVAILABLE, CAPTURE_IDENTITY_MISMATCH — a
  // genuine, non-transient problem with THIS link; retrying it verbatim
  // would not help. NEEDS_PRODUCT_DATA/BROWSER_RESOLUTION_REQUIRED are
  // handled by the caller via browser capture BEFORE reaching this
  // function in the normal flow; if one still arrives here (capture
  // unavailable/also insufficient), it's likewise a final FAILED, not a
  // silent retry loop.
  return { status: "FAILED", error: "reason" in result ? result.reason : "This link could not be analysed." };
}

/**
 * Browser-capture failures mapped onto the same queue vocabulary.
 * CAPTURE_INCOMPLETE/CAPTURE_TIMEOUT/CAPTURE_IDENTITY_MISMATCH are all
 * TRANSIENT (retried automatically, as a whole new item/session, up to
 * MAX_ITEM_RETRIES — task section 6: "the user should not have to click
 * Retry") — the extension's own capture-session.js already retries an
 * ambiguous/not-yet-ready read (CAPTURE_INCOMPLETE) for the full capture
 * deadline, AND now retries a transient identity mismatch within a bounded
 * settle window (see IDENTITY_MISMATCH_SETTLE_MS, capture-session.js) before
 * ever reporting a terminal status at all. By the time any of the three
 * reaches HERE, the extension has already exhausted its own in-session
 * retry — this is the SECOND, coarser layer of resilience: a whole-item
 * automatic retry (fresh session, fresh navigation via getOrCreateWorkerTab)
 * bounded at MAX_ITEM_RETRIES, never infinite, never silently publishing a
 * wrong product — a genuinely wrong link still ends up FAILED (task section
 * 6: "manual Retry should remain only for a final FAILED item after
 * automatic retries are exhausted").
 *
 * LOGIN_REQUIRED is reported ONLY for CAPTURE_LOGIN_REQUIRED — real,
 * deterministic evidence of a Shopee login/verification wall
 * (isShopeeLoginPage, capture-session.js).
 */
export function classifyCaptureFailure(reason: ShopeeCaptureFailureReason): ResultClassification {
  if (reason === "CAPTURE_TIMEOUT" || reason === "CAPTURE_INCOMPLETE" || reason === "CAPTURE_IDENTITY_MISMATCH") {
    return {
      status: "TRANSIENT",
      error:
        reason === "CAPTURE_TIMEOUT"
          ? "Capture timed out waiting for the Shopee page to load."
          : reason === "CAPTURE_INCOMPLETE"
            ? "Could not confidently read this product's price within the capture deadline."
            : "The captured page didn't settle on the expected product in time.",
    };
  }

  if (reason === "CAPTURE_LOGIN_REQUIRED") {
    return { status: "LOGIN_REQUIRED", error: "Shopee showed a login/verification page — sign in manually, then retry this item." };
  }

  if (reason === "CAPTURE_EXTENSION_NOT_FOUND") {
    return { status: "FAILED", error: "Cheapskit Shopee Capture extension is not installed or enabled." };
  }

  return { status: "FAILED", error: "That doesn't look like a Shopee product page." };
}

export function needsBrowserCapture(result: AnalyzeShopeeLinkResult): result is Extract<AnalyzeShopeeLinkResult, { status: "NEEDS_PRODUCT_DATA" | "BROWSER_RESOLUTION_REQUIRED" }> {
  return result.status === "NEEDS_PRODUCT_DATA" || result.status === "BROWSER_RESOLUTION_REQUIRED";
}

export function extractIdentity(result: AnalyzeShopeeLinkResult): { shopId?: string; itemId?: string; title?: string; currentPrice?: number } {
  if ("facts" in result) {
    return { shopId: result.facts.shopId, itemId: result.facts.itemId, title: result.facts.title, currentPrice: result.facts.currentPrice ?? undefined };
  }

  if (result.status === "NEEDS_PRODUCT_DATA") {
    return { shopId: result.shopId ?? undefined, itemId: result.itemId ?? undefined };
  }

  return {};
}

// -----------------------------------------------------------------------------
// The controller — plain state + subscription, no React.
// -----------------------------------------------------------------------------

export type ShopeeExtensionStatus = "unknown" | "checking" | "READY" | "NOT_CONNECTED";

export interface ShopeeQueueState {
  items: ShopeeQueueItem[];
  paused: boolean;
  processing: boolean;
  currentItemId: string | null;
  extensionStatus: ShopeeExtensionStatus;
}

const INITIAL_STATE: ShopeeQueueState = { items: [], paused: false, processing: false, currentItemId: null, extensionStatus: "unknown" };

/**
 * The shape useShopeeCapture() returns, handed to the controller via
 * `setCaptureBridge` — deliberately NOT via a ref passed at construction
 * time. This project's lint rules (react-hooks/refs) flag a ref being
 * passed into ANY function call during render, even indirectly (e.g. into
 * a `useState` lazy initializer), since a React Compiler can't statically
 * prove the callee won't dereference `.current` synchronously. Since
 * `useShopeeCapture()`'s returned object is a plain value that changes
 * every render anyway (backed by its own internal `useState`), the React
 * wrapper instead calls `setCaptureBridge` from a `useEffect` — a genuine
 * non-render context — every time that value changes, which is exactly the
 * multi-tick cadence `runBrowserCapture`'s polling already expects (see
 * that function's own doc: it is never read synchronously in the same tick
 * it was written, only polled every 200ms across renders).
 */
export interface ShopeeCaptureBridge {
  state: ShopeeCaptureState;
  startCapture: (affiliateUrl: string, shopId: string | null, itemId: string | null, queueItemId?: string) => void;
}

export interface ShopeeQueueControllerDeps {
  analyzeLink: (affiliateUrl: string) => Promise<ShopeeIntakeActionState>;
  analyzeCaptured: (affiliateUrl: string, facts: CapturedShopeeFacts) => Promise<ShopeeIntakeActionState>;
  /** Extension readiness handshake (production bug fix, task section 2) — resolved BEFORE any queue item is created. */
  checkExtensionReady: () => Promise<boolean>;
  /**
   * Tells the extension to close its dedicated capture worker window — called
   * once when the batch genuinely completes (no items left pending) or is
   * explicitly reset, never per-item. Optional so existing tests that don't
   * care about the worker window's lifecycle need no changes.
   */
  notifyQueueComplete?: () => void;
}

export interface ShopeeQueueController {
  getState: () => ShopeeQueueState;
  subscribe: (listener: () => void) => () => void;
  /** Called from a useEffect whenever useShopeeCapture()'s returned object changes — see ShopeeCaptureBridge's own doc. */
  setCaptureBridge: (bridge: ShopeeCaptureBridge) => void;
  /** Parses, validates the extension, enqueues, and immediately starts processing — ONE call does everything (task sections 4/5: "one button," "queue auto-start," no separate start()). */
  processLinks: (rawText: string) => Promise<ParsedQueueInput>;
  pause: () => void;
  resume: () => void;
  retryItem: (itemId: string) => void;
  reset: () => void;
}

export function createShopeeQueueController(deps: ShopeeQueueControllerDeps): ShopeeQueueController {
  let state: ShopeeQueueState = INITIAL_STATE;
  const listeners = new Set<() => void>();
  let running = false;
  // Set via setCaptureBridge (see that method's own doc) — null only for
  // the brief window before the React wrapper's first effect runs, which
  // is always before a user can possibly click anything.
  let captureBridge: ShopeeCaptureBridge | null = null;

  function setState(patch: Partial<ShopeeQueueState>): void {
    state = { ...state, ...patch };

    for (const listener of listeners) {
      listener();
    }
  }

  function updateItem(id: string, patch: Partial<ShopeeQueueItem>): void {
    setState({ items: state.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
  }

  async function finishItem(item: ShopeeQueueItem, classification: ResultClassification): Promise<void> {
    if (classification.status === "TRANSIENT") {
      const retryCount = item.retryCount + 1;

      if (shouldRetryTransientFailure(item.retryCount)) {
        updateItem(item.id, { status: "PENDING", retryCount, error: classification.error });

        return;
      }

      updateItem(item.id, { status: "FAILED", retryCount, error: classification.error });

      return;
    }

    updateItem(item.id, {
      status: classification.status,
      verdict: classification.verdict,
      score: classification.score,
      error: classification.error,
    });
  }

  async function processOneItem(item: ShopeeQueueItem): Promise<void> {
    updateItem(item.id, { status: "RESOLVING" });

    const actionState = await deps.analyzeLink(item.affiliateUrl);
    let finalState: ShopeeIntakeActionState = actionState;

    if (actionState.status === "result" && needsBrowserCapture(actionState.result)) {
      const identity = extractIdentity(actionState.result);

      updateItem(item.id, { status: "CAPTURING", shopId: identity.shopId, itemId: identity.itemId });

      const captured = await runBrowserCapture(() => captureBridge, item.affiliateUrl, identity.shopId ?? null, identity.itemId ?? null, item.id);

      if (captured.status === "captured") {
        updateItem(item.id, { status: "ANALYZING" });
        finalState = await deps.analyzeCaptured(item.affiliateUrl, captured.facts);
      } else {
        await finishItem(item, classifyCaptureFailure(captured.reason));

        return;
      }
    } else {
      updateItem(item.id, { status: "ANALYZING" });
    }

    if (finalState.status === "error") {
      await finishItem(item, { status: "TRANSIENT", error: finalState.message });

      return;
    }

    const result = extractCapturedResult(finalState);

    if (!result) {
      await finishItem(item, { status: "FAILED", error: "No result returned." });

      return;
    }

    const identity = extractIdentity(result);
    const duplicate = identity.shopId && identity.itemId ? findEarlierDuplicate(state.items, identity.shopId, identity.itemId, item.id) : null;

    if (duplicate) {
      updateItem(item.id, {
        status: "DUPLICATE",
        duplicateOfId: duplicate.id,
        shopId: identity.shopId,
        itemId: identity.itemId,
        title: identity.title,
      });

      return;
    }

    updateItem(item.id, { title: identity.title, currentPrice: identity.currentPrice, shopId: identity.shopId, itemId: identity.itemId });
    await finishItem(item, classifyAnalysisResult(result));
  }

  async function runLoop(): Promise<void> {
    if (running) {
      return;
    }

    running = true;
    setState({ processing: true });

    try {
      // Concurrency = 1 by construction: this loop only ever awaits ONE
      // item's full completion (including any browser capture) before
      // asking selectNextQueueItem for the next one. `state.items` is read
      // fresh on every iteration — the plain closure variable, not a stale
      // copy — so a retried/re-queued item (finishItem setting it back to
      // PENDING) or a freshly enqueued one is always visible immediately.
      while (true) {
        const next = selectNextQueueItem(state.items, state.paused);

        if (!next) {
          break;
        }

        setState({ currentItemId: next.id });
        await processOneItem(next);
        setState({ currentItemId: null });
      }
    } finally {
      running = false;
      setState({ processing: false });

      // Nothing left to do right now (genuinely done, or paused with an
      // empty pending list either way means idle) — close the dedicated
      // worker window rather than leaving it open indefinitely. A resumed
      // batch (resume() -> runLoop()) simply opens a fresh one on its next
      // item via getOrCreateWorkerTab.
      const stillHasPending = state.items.some((item) => item.status === "PENDING");

      if (!stillHasPending) {
        deps.notifyQueueComplete?.();
      }
    }
  }

  async function processLinks(rawText: string): Promise<ParsedQueueInput> {
    const parsed = parseQueueInput(rawText);

    if (parsed.urls.length === 0) {
      return parsed;
    }

    setState({ extensionStatus: "checking" });

    const ready = await deps.checkExtensionReady();

    if (!ready) {
      // "Do not queue 50 items if the extension cannot process them" (task
      // section 2) — no items are created at all when the handshake fails.
      setState({ extensionStatus: "NOT_CONNECTED" });

      return parsed;
    }

    // Enqueue AND start in the same synchronous continuation, reading
    // `state.items` directly (just reassigned by the setState call right
    // above this line) — this is the actual production bug fix (see this
    // module's own top-of-file doc).
    setState({ extensionStatus: "READY", items: [...state.items, ...buildQueueItems(parsed.urls)], paused: false });
    void runLoop();

    return parsed;
  }

  function pause(): void {
    // Never mid-item: the running item's own await already in flight simply
    // finishes; selectNextQueueItem just won't be handed another one.
    setState({ paused: true });
  }

  function resume(): void {
    setState({ paused: false });
    void runLoop();
  }

  function retryItem(itemId: string): void {
    const item = state.items.find((candidate) => candidate.id === itemId);

    if (!item || (item.status !== "FAILED" && item.status !== "LOGIN_REQUIRED")) {
      return;
    }

    updateItem(itemId, { status: "PENDING", error: undefined });
    void runLoop();
  }

  function reset(): void {
    state = INITIAL_STATE;
    deps.notifyQueueComplete?.();

    for (const listener of listeners) {
      listener();
    }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    setCaptureBridge: (bridge) => {
      captureBridge = bridge;
    },
    processLinks,
    pause,
    resume,
    retryItem,
    reset,
  };
}

type BrowserCaptureOutcome = { status: "captured"; facts: CapturedShopeeFacts } | { status: "failed"; reason: ShopeeCaptureFailureReason };

/**
 * Drives the capture bridge's async phases to a terminal outcome for one
 * queue item — always resolves (CAPTURE_TIMEOUT/CAPTURE_EXTENSION_NOT_FOUND
 * are themselves terminal "failed" phases). `getBridge()` is called fresh
 * on every poll tick (never captured once) so it always sees whatever the
 * React wrapper's latest `setCaptureBridge` call provided.
 */
async function runBrowserCapture(
  getBridge: () => ShopeeCaptureBridge | null,
  affiliateUrl: string,
  shopId: string | null,
  itemId: string | null,
  queueItemId: string
): Promise<BrowserCaptureOutcome> {
  getBridge()?.startCapture(affiliateUrl, shopId, itemId, queueItemId);

  return new Promise((resolve) => {
    const check = () => {
      const captureState = getBridge()?.state;

      if (!captureState) {
        setTimeout(check, 200);

        return;
      }

      if (captureState.phase === "captured") {
        resolve({ status: "captured", facts: captureState.facts });

        return;
      }

      if (captureState.phase === "failed") {
        resolve({ status: "failed", reason: captureState.reason });

        return;
      }

      setTimeout(check, 200);
    };

    check();
  });
}

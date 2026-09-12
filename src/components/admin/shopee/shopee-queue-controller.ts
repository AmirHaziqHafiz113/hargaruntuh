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
  /**
   * File-import identity hardening (production bug: alternating
   * CAPTURE_IDENTITY_MISMATCH specific to file-imported batches). Set ONLY
   * for a file-imported item whose row's Product Link resolved to a genuine
   * shopId+itemId pair (see import-file-parser.ts's `resolveRow`) — always
   * both present together or both absent, NEVER one without the other (a
   * queue item never carries a mixed known/unknown identity). Paste-link
   * items always leave these undefined — that path is completely unchanged.
   *
   * Set exactly once, when the item is enqueued (buildImportedQueueItems
   * below), and never mutated afterward — including across automatic
   * retries (task section 7: "same expectedShopId, same expectedItemId").
   *
   * Identity authority order for a file-imported item (identity-authority
   * fix — production investigation confirmed the server's own per-request
   * shortlink resolver can occasionally return the wrong identity):
   *   1. Product Link shopId+itemId (this pair) — the authoritative
   *      EXPECTED identity.
   *   2. Offer Link (`affiliateUrl`) — the exact affiliate/navigation URL,
   *      unrelated to identity.
   *   3. The server's own `resolveShopeeAffiliateLink` resolution —
   *      ADVISORY only for a file-imported item. A disagreement with (1) is
   *      logged (see findIdentityConflict/SERVER_RESOLUTION_CONFLICT below)
   *      but never terminal by itself.
   *   4. The browser capture's actual shopId+itemId — the one real
   *      factual check, verified against (1) via resolveExpectedIdentity. A
   *      genuine disagreement here (the affiliate link truly lands on the
   *      wrong product) still fails safely as CAPTURE_IDENTITY_MISMATCH —
   *      unchanged, existing behaviour.
   * A paste-link item carries no (1) at all, so `processOneItem` falls back
   * to (3) exactly as before — that path is completely unchanged.
   */
  expectedShopId?: string;
  expectedItemId?: string;
  /** The file's own Product Link for this row — identity EVIDENCE only, never the CTA/affiliate URL used for processing or storage (that remains `affiliateUrl`, always the Offer Link when the file had one). */
  sourceProductUrl?: string;
  /** The file's Item Name column — a display hint only, exactly like `title` is elsewhere in this file; never fed into deal/category/capture logic. */
  importedItemName?: string;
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

// -----------------------------------------------------------------------------
// [shopee-file-item] diagnostics (task section 9) — scoped to file-imported
// items only (those carrying expectedShopId/expectedItemId); a plain
// paste-link item never logs here at all, keeping this log free of noise
// for the unaffected path. Never logs the affiliate URL or any tracking
// parameter — only queue position/id and Shopee's own numeric shopId/itemId
// (not secrets), same posture as the extension's own [shopee-capture-lifecycle]
// diagnostics (background.js).
// -----------------------------------------------------------------------------

const FILE_ITEM_LOG_PREFIX = "[shopee-file-item]";

function shortId(id: string | undefined): string {
  return typeof id === "string" && id.length > 0 ? id.slice(0, 8) : "unknown";
}

function logFileItemEvent(item: ShopeeQueueItem, queuePosition: number, event: string, extra: Record<string, string | number | undefined> = {}): void {
  if (!item.expectedShopId || !item.expectedItemId) {
    return;
  }

  const parts = [
    `event=${event}`,
    `queuePosition=${queuePosition}`,
    `queueItemId=${shortId(item.id)}`,
    `expectedShopId=${item.expectedShopId}`,
    `expectedItemId=${item.expectedItemId}`,
  ];

  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) {
      parts.push(`${key}=${value}`);
    }
  }

  console.log(FILE_ITEM_LOG_PREFIX, parts.join(" "));
}

function defaultQueueItemId(_url: string, index: number): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `queue-item-${index}-${Date.now()}`;
}

// -----------------------------------------------------------------------------
// FILE IMPORT — the SAME queue, given ONE row object per item (never a URLs
// array plus a separate parallel identity array — task section 6's own
// audit concern). This is the only place file-imported rows convert to
// queue items; the resulting ShopeeQueueItem[] then flows through the
// EXACT same runLoop/processOneItem/retry/capture engine paste-link items
// use.
// -----------------------------------------------------------------------------

export interface ShopeeQueueSourceRow {
  affiliateUrl: string;
  expectedShopId?: string;
  expectedItemId?: string;
  sourceProductUrl?: string;
  importedItemName?: string;
}

export interface ParsedQueueRows {
  rows: ShopeeQueueSourceRow[];
  /** Exact-affiliateUrl duplicates removed at the QUEUE layer — the file parser (import-file-parser.ts) already deduped by shopId+itemId/URL upstream; this mirrors parseQueueInput's own dedup rule for consistency, operating on the row objects themselves. */
  duplicatesRemoved: number;
  /** True when more than MAX_QUEUE_ITEMS distinct rows were supplied — only the first MAX_QUEUE_ITEMS are kept (same limit, same "never silently drop without telling the admin" contract as parseQueueInput). */
  truncated: boolean;
}

/**
 * Same dedup + MAX_QUEUE_ITEMS truncation semantics as parseQueueInput,
 * applied to whole row objects (first occurrence wins) — never splits a
 * row's affiliateUrl from its identity hints into separate arrays at any
 * point, so there is no index/offset for a dedup or truncation step to ever
 * misalign (task section 6).
 */
export function dedupeAndTruncateImportedRows(rows: ShopeeQueueSourceRow[]): ParsedQueueRows {
  const seen = new Set<string>();
  const deduped: ShopeeQueueSourceRow[] = [];

  for (const row of rows) {
    const key = row.affiliateUrl.trim();

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(row);
  }

  const duplicatesRemoved = rows.length - deduped.length;
  const truncated = deduped.length > MAX_QUEUE_ITEMS;
  const finalRows = truncated ? deduped.slice(0, MAX_QUEUE_ITEMS) : deduped;

  return { rows: finalRows, duplicatesRemoved, truncated };
}

/** One queue item built directly from one row object — see this section's own top-of-block doc. */
export function buildImportedQueueItems(rows: ShopeeQueueSourceRow[], makeId: (url: string, index: number) => string = defaultQueueItemId): ShopeeQueueItem[] {
  return rows.map((row, index) => ({
    id: makeId(row.affiliateUrl, index),
    affiliateUrl: row.affiliateUrl,
    status: "PENDING",
    retryCount: 0,
    ...(row.expectedShopId && row.expectedItemId ? { expectedShopId: row.expectedShopId, expectedItemId: row.expectedItemId } : {}),
    ...(row.sourceProductUrl ? { sourceProductUrl: row.sourceProductUrl } : {}),
    ...(row.importedItemName ? { importedItemName: row.importedItemName } : {}),
  }));
}

/**
 * Task section 5: what identity a capture session should expect for this
 * item. A file-imported item's OWN preserved hints are used ONLY as a
 * complete pair (never one half from the file and the other half from a
 * separate resolution — task section 3's "do not derive expected identity
 * from mutable/global/current-row state" applies just as much to
 * accidentally MIXING two different identity sources as it does to reading
 * stale state). Falls back to whatever the server's own resolution of the
 * affiliate link found — the exact, unchanged behaviour for a paste-link
 * item, which never carries expectedShopId/expectedItemId at all.
 */
export function resolveExpectedIdentity(
  item: Pick<ShopeeQueueItem, "expectedShopId" | "expectedItemId">,
  resolved: { shopId?: string; itemId?: string }
): { shopId: string | null; itemId: string | null } {
  if (item.expectedShopId && item.expectedItemId) {
    return { shopId: item.expectedShopId, itemId: item.expectedItemId };
  }

  return { shopId: resolved.shopId ?? null, itemId: resolved.itemId ?? null };
}

export interface AffiliateLinkIdentityConflict {
  expectedShopId: string;
  expectedItemId: string;
  resolvedShopId: string;
  resolvedItemId: string;
}

/**
 * Detects a disagreement between the file's already-known expected identity
 * (from that row's own Product Link) and whatever the server's OWN
 * redirect-following resolution of the Offer Link came up with. Both sides
 * must be genuinely known (non-empty) to compare at all; an item with no
 * file hint (paste-link mode), or a resolution that yielded no identity yet
 * (BROWSER_RESOLUTION_REQUIRED), has nothing to conflict with and this
 * returns null — never a false alarm from an absence of evidence.
 *
 * Identity-authority fix: the server's own per-request shortlink resolver
 * was confirmed (production investigation) to occasionally return the wrong
 * identity even for a genuinely correct affiliate link. A conflict found
 * here is therefore ADVISORY only — logged as SERVER_RESOLUTION_CONFLICT by
 * the caller (processOneItem), never a terminal failure by itself. The
 * file's own identity remains authoritative and is what the browser capture
 * is actually verified against (resolveExpectedIdentity below) — the real,
 * factual check is the capture, not this pre-capture resolution.
 */
export function findIdentityConflict(
  item: Pick<ShopeeQueueItem, "expectedShopId" | "expectedItemId">,
  resolved: { shopId?: string; itemId?: string }
): AffiliateLinkIdentityConflict | null {
  if (!item.expectedShopId || !item.expectedItemId || !resolved.shopId || !resolved.itemId) {
    return null;
  }

  if (item.expectedShopId === resolved.shopId && item.expectedItemId === resolved.itemId) {
    return null;
  }

  return {
    expectedShopId: item.expectedShopId,
    expectedItemId: item.expectedItemId,
    resolvedShopId: resolved.shopId,
    resolvedItemId: resolved.itemId,
  };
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
  /**
   * Returns the captureId it just generated (cleanup task section 7's own
   * production bug fix) — `runBrowserCapture` below uses this to correlate
   * against `state.captureId`, so a captured/failed state left over from a
   * PREVIOUS item's capture (observed before this hook has had a chance to
   * propagate its own fresh "waiting" state across a React commit/effect
   * cycle) can never be mistaken for this item's own result.
   */
  startCapture: (affiliateUrl: string, shopId: string | null, itemId: string | null, queueItemId?: string) => string;
}

export interface ShopeeQueueControllerDeps {
  analyzeLink: (affiliateUrl: string) => Promise<ShopeeIntakeActionState>;
  /**
   * `trustedIdentity` is passed only for a file-imported item's trusted
   * capture (see processOneItem's trustedFileIdentity branch) — when
   * present, the server skips its own affiliate-link re-resolution entirely
   * and verifies the capture directly against this identity instead (task:
   * "removing affiliate shortlinks from the browser-capture path"). Absent
   * for every other call (paste-link items), preserving the existing
   * resolve-and-compare behaviour unchanged.
   */
  analyzeCaptured: (affiliateUrl: string, facts: CapturedShopeeFacts, trustedIdentity?: { shopId: string; itemId: string }) => Promise<ShopeeIntakeActionState>;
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
  /** FILE IMPORT's own enqueue entry point — see processImportedRows' own doc. */
  processImportedRows: (rows: ShopeeQueueSourceRow[]) => Promise<ParsedQueueRows>;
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
    // The one place that knows for certain whether this outcome is a real
    // terminal state or an automatic retry-back-to-PENDING — centralizing
    // the [shopee-file-item] TERMINAL log here (task section 9) avoids
    // ever logging it for an item that is actually about to be retried.
    const queuePosition = state.items.findIndex((candidate) => candidate.id === item.id);

    if (classification.status === "TRANSIENT") {
      const retryCount = item.retryCount + 1;

      if (shouldRetryTransientFailure(item.retryCount)) {
        // Task section 7: the retried item keeps its OWN expectedShopId/
        // expectedItemId untouched (this patch never includes them) — the
        // next processOneItem call for this same item.id will read them
        // straight back off `item`, fresh from state.items, exactly as
        // before the retry. Only captureId/tabId are new (runBrowserCapture
        // always starts a fresh capture via useShopeeCapture.startCapture).
        logFileItemEvent(item, queuePosition, "RETRY_STARTED");
        updateItem(item.id, { status: "PENDING", retryCount, error: classification.error });

        return;
      }

      logFileItemEvent(item, queuePosition, "TERMINAL");
      updateItem(item.id, { status: "FAILED", retryCount, error: classification.error });

      return;
    }

    logFileItemEvent(item, queuePosition, "TERMINAL");
    updateItem(item.id, {
      status: classification.status,
      verdict: classification.verdict,
      score: classification.score,
      error: classification.error,
    });
  }

  async function processOneItem(item: ShopeeQueueItem): Promise<void> {
    const queuePosition = state.items.findIndex((candidate) => candidate.id === item.id);

    updateItem(item.id, { status: "RESOLVING" });

    // File-import identity hardening — "removing affiliate shortlinks from
    // the browser-capture path". A file-imported row whose Product Link
    // resolved to a COMPLETE identity pair (see ShopeeQueueItem's own doc —
    // expectedShopId/expectedItemId/sourceProductUrl are always set
    // together, by construction, in buildImportedQueueItems) skips server-
    // side affiliate-link (Offer Link) resolution ENTIRELY: no
    // `deps.analyzeLink` call, no `resolveShopeeAffiliateLink` network
    // request, no shortlink-redirect ambiguity to disagree with anything.
    // Chrome navigates DIRECTLY to the Product Link (`captureUrl` below) —
    // the Offer Link (`item.affiliateUrl`) is never used for navigation in
    // this path, only preserved for storage/CTA (task sections 1/4/6). A
    // paste-link item, or a file row lacking a usable Product Link, has no
    // `sourceProductUrl` and falls through to the existing resolve-and-
    // capture behaviour unchanged (task section 7's fallback) — that `else`
    // branch below is untouched from before this fix.
    const trustedFileIdentity =
      item.sourceProductUrl && item.expectedShopId && item.expectedItemId
        ? { shopId: item.expectedShopId, itemId: item.expectedItemId }
        : null;

    let finalState: ShopeeIntakeActionState;

    if (trustedFileIdentity) {
      const captureUrl = item.sourceProductUrl as string;

      updateItem(item.id, { status: "CAPTURING", shopId: trustedFileIdentity.shopId, itemId: trustedFileIdentity.itemId });
      logFileItemEvent(item, queuePosition, "CAPTURE_STARTED");

      const captured = await runBrowserCapture(() => captureBridge, captureUrl, trustedFileIdentity.shopId, trustedFileIdentity.itemId, item.id);

      if (captured.status !== "captured") {
        if (captured.reason === "CAPTURE_IDENTITY_MISMATCH") {
          logFileItemEvent(item, queuePosition, "CAPTURE_MISMATCH", { actualShopId: captured.actualShopId, actualItemId: captured.actualItemId });
        }

        await finishItem(item, classifyCaptureFailure(captured.reason));

        return;
      }

      logFileItemEvent(item, queuePosition, "CAPTURE_MATCHED", { actualShopId: captured.facts.shopId, actualItemId: captured.facts.itemId });
      updateItem(item.id, { status: "ANALYZING" });
      // Task section 3/6: the Offer Link (item.affiliateUrl) is still what
      // gets stored as affiliate_url/the public CTA — only the identity
      // CHECK is trusted-file-identity-only, zero network calls (see
      // analyzeCapturedShopeeFactsAgainstTrustedIdentity, analyze-captured.ts).
      finalState = await deps.analyzeCaptured(item.affiliateUrl, captured.facts, trustedFileIdentity);
    } else {
      const actionState = await deps.analyzeLink(item.affiliateUrl);

      finalState = actionState;

      if (actionState.status === "result") {
        const resolvedIdentity = extractIdentity(actionState.result);

        logFileItemEvent(item, queuePosition, "RESOLVED", { resolvedShopId: resolvedIdentity.shopId, resolvedItemId: resolvedIdentity.itemId });

        // Identity-authority fix (kept for the fallback path only — a
        // genuine file-import row with a usable Product Link never reaches
        // here any more, see the trusted branch above): the server's OWN
        // resolution of the Offer Link is ADVISORY only for a file-imported
        // item, never terminal by itself.
        const conflict = findIdentityConflict(item, resolvedIdentity);

        if (conflict) {
          logFileItemEvent(item, queuePosition, "SERVER_RESOLUTION_CONFLICT", {
            resolvedShopId: conflict.resolvedShopId,
            resolvedItemId: conflict.resolvedItemId,
          });
        }
      }

      if (actionState.status === "result" && needsBrowserCapture(actionState.result)) {
        const resolvedIdentity = extractIdentity(actionState.result);
        // Task section 3/5 (prior fix): a file-imported item's OWN
        // preserved identity hints, when present, are authoritative for
        // what THIS capture session expects. A paste-link item, which
        // never carries these hints, falls back to the server-resolved
        // identity exactly as before — that path is completely unchanged.
        const expected = resolveExpectedIdentity(item, resolvedIdentity);

        updateItem(item.id, { status: "CAPTURING", shopId: expected.shopId ?? undefined, itemId: expected.itemId ?? undefined });
        logFileItemEvent(item, queuePosition, "CAPTURE_STARTED");

        const captured = await runBrowserCapture(() => captureBridge, item.affiliateUrl, expected.shopId, expected.itemId, item.id);

        if (captured.status === "captured") {
          logFileItemEvent(item, queuePosition, "CAPTURE_MATCHED", { actualShopId: captured.facts.shopId, actualItemId: captured.facts.itemId });
          updateItem(item.id, { status: "ANALYZING" });
          finalState = await deps.analyzeCaptured(item.affiliateUrl, captured.facts);
        } else {
          if (captured.reason === "CAPTURE_IDENTITY_MISMATCH") {
            logFileItemEvent(item, queuePosition, "CAPTURE_MISMATCH", { actualShopId: captured.actualShopId, actualItemId: captured.actualItemId });
          }

          await finishItem(item, classifyCaptureFailure(captured.reason));

          return;
        }
      } else {
        updateItem(item.id, { status: "ANALYZING" });
      }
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
      logFileItemEvent(item, queuePosition, "TERMINAL");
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

  /**
   * FILE IMPORT's own enqueue entry point — the SAME queue, given whole row
   * objects instead of bare URL text, so expectedShopId/expectedItemId/
   * sourceProductUrl/importedItemName survive into the queue item (task
   * sections 1/2). Mirrors processLinks' own extension-check-then-enqueue-
   * then-start shape exactly; everything after enqueue (runLoop,
   * processOneItem, retries, capture, analysis, publication) is the
   * identical shared engine.
   */
  async function processImportedRows(sourceRows: ShopeeQueueSourceRow[]): Promise<ParsedQueueRows> {
    sourceRows.forEach((row, index) => {
      if (row.expectedShopId && row.expectedItemId) {
        console.log(
          FILE_ITEM_LOG_PREFIX,
          `event=IMPORTED queuePosition=${index} expectedShopId=${row.expectedShopId} expectedItemId=${row.expectedItemId}`
        );
      }
    });

    const parsed = dedupeAndTruncateImportedRows(sourceRows);

    if (parsed.rows.length === 0) {
      return parsed;
    }

    setState({ extensionStatus: "checking" });

    const ready = await deps.checkExtensionReady();

    if (!ready) {
      setState({ extensionStatus: "NOT_CONNECTED" });

      return parsed;
    }

    const newItems = buildImportedQueueItems(parsed.rows);

    newItems.forEach((item, index) => logFileItemEvent(item, state.items.length + index, "ENQUEUED"));

    setState({ extensionStatus: "READY", items: [...state.items, ...newItems], paused: false });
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
    processImportedRows,
    pause,
    resume,
    retryItem,
    reset,
  };
}

type BrowserCaptureOutcome =
  | { status: "captured"; facts: CapturedShopeeFacts }
  /** actualShopId/actualItemId are diagnostics only (task section 9's CAPTURE_MISMATCH event) — populated only for a CAPTURE_IDENTITY_MISMATCH reason; never consulted by classifyCaptureFailure or any retry decision. */
  | { status: "failed"; reason: ShopeeCaptureFailureReason; actualShopId?: string; actualItemId?: string };

/**
 * Drives the capture bridge's async phases to a terminal outcome for one
 * queue item — always resolves (CAPTURE_TIMEOUT/CAPTURE_EXTENSION_NOT_FOUND
 * are themselves terminal "failed" phases). `getBridge()` is called fresh
 * on every poll tick (never captured once) so it always sees whatever the
 * React wrapper's latest `setCaptureBridge` call provided.
 *
 * -----------------------------------------------------------------------------
 * Production bug fix (cleanup task section 7): the alternating odd/even
 * CAPTURE_IDENTITY_MISMATCH pattern in bulk file-import queues
 * -----------------------------------------------------------------------------
 * Root cause: `getBridge()?.state` is NOT this function's own private copy
 * — it is `useShopeeCapture()`'s CURRENT React state, relayed into the
 * queue controller by a `useEffect` in useShopeeQueue.ts (`setCaptureBridge`)
 * that only runs AFTER a render has committed. Calling `startCapture()`
 * schedules a React state update (`setState({phase: "waiting", ...})`)
 * inside the hook — it does NOT synchronously change what `getBridge().state`
 * returns. This function's `check()` was previously called ONCE,
 * synchronously, immediately after `startCapture()`, in the very same
 * synchronous continuation — before React could possibly have committed
 * that render and re-run the effect. That first `check()` therefore always
 * read whatever `state` was leftover from the PREVIOUS item's own capture —
 * for the very first queue item this is harmless (`{phase: "idle"}`, since
 * nothing has run yet), but for every item after it, `state` is the
 * PREVIOUS item's own terminal `"captured"`/`"failed"` phase. Since that
 * phase looks exactly like a real, current result, `check()` resolved
 * IMMEDIATELY with the WRONG item's facts/failure — producing exactly the
 * reported pattern (item 1 has nothing stale to misread and works; item 2
 * misreads item 1's own state; by the time item 3 starts, real async work
 * — the server round trip inside `deps.analyzeCaptured`/`deps.analyzeLink`
 * — has given React enough wall-clock time to flush at least one commit,
 * so item 3 often reads genuinely fresh "waiting" state and works; item 4
 * then repeats item 2's own misread against item 3's leftover state, and so
 * on) — an odd/even alternation that is a direct, deterministic consequence
 * of this event/render-timing gap, not a fault in capture identity
 * verification itself (which was already correct — it was simply being fed
 * the WRONG item's own facts to verify against).
 *
 * Fix: `startCapture()` now returns the captureId it just generated
 * (ShopeeCaptureBridge's own doc), and every non-idle `ShopeeCaptureState`
 * now carries the captureId it belongs to (useShopeeCapture.ts). `check()`
 * below now REQUIRES `captureState.captureId === captureId` (the exact
 * value just returned for THIS call) before ever treating a
 * "captured"/"failed" phase as this item's own result — a leftover state
 * from a previous item can never match, by construction, and simply keeps
 * this function polling (exactly as if the bridge had not updated yet at
 * all, which is the truthful description of what's actually happening)
 * until the REAL result for this captureId arrives.
 */
/**
 * Exported (Shopee Priority Refresh Scheduler, task section 5) so the
 * refresh-queue runner (shopee-refresh-queue-controller.ts) can drive the
 * SAME captureId-correlated capture bridge this bulk-intake queue already
 * uses — this function's own delicate, previously-bug-fixed
 * correlation/polling logic (see its doc above) is reused completely
 * unmodified, never re-implemented a second time.
 */
export async function runBrowserCapture(
  getBridge: () => ShopeeCaptureBridge | null,
  affiliateUrl: string,
  shopId: string | null,
  itemId: string | null,
  queueItemId: string
): Promise<BrowserCaptureOutcome> {
  const captureId = getBridge()?.startCapture(affiliateUrl, shopId, itemId, queueItemId);

  return new Promise((resolve) => {
    const check = () => {
      const captureState = getBridge()?.state;

      if (!captureState || captureState.phase === "idle" || captureState.captureId !== captureId) {
        setTimeout(check, 200);

        return;
      }

      if (captureState.phase === "captured") {
        resolve({ status: "captured", facts: captureState.facts });

        return;
      }

      if (captureState.phase === "failed") {
        resolve({ status: "failed", reason: captureState.reason, actualShopId: captureState.actualShopId, actualItemId: captureState.actualItemId });

        return;
      }

      setTimeout(check, 200);
    };

    check();
  });
}

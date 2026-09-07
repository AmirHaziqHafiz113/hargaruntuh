/**
 * Pure content-script orchestration for shopee-capture.js — the parts of
 * "find my active session, then poll until a terminal decision" that CAN
 * be unit tested without a real browser tab/timer/chrome API.
 *
 * Two concerns kept deliberately separate:
 *
 *   findActiveSessionWithRetry — closes the small window between
 *   background.js finishing `chrome.tabs.create()` and THIS tab's content
 *   script starting up, by retrying CAPTURE_QUERY briefly rather than
 *   giving up on the first "not active yet" response.
 *
 *   startCaptureLoop — polls a caller-supplied `decide(elapsedMs)` function
 *   on an interval until it returns a non-"pending" decision. Elapsed time
 *   is measured from `session.createdAt` (the ORIGINAL capture-session
 *   start time, threaded through from background.js's CAPTURE_QUERY
 *   response) rather than from when THIS particular script instance
 *   happened to start — critical because Shopee's own redirect chain can
 *   tear down and re-inject a fresh content-script instance on every hop;
 *   without this, each fresh instance would restart its own ~10s budget
 *   from zero and a multi-hop redirect could make the capture look like it
 *   is perpetually "just starting", or worse, let an early, slow
 *   intermediate hop conclude CAPTURE_UNSUPPORTED_PAGE and tear down the
 *   session before the real product page ever loads.
 */

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const QUERY_RETRY_ATTEMPTS = 6;
const QUERY_RETRY_DELAY_MS = 250;

/**
 * Retries `sendMessage({type:"CAPTURE_QUERY"})` up to `attempts` times,
 * `delayMs` apart, returning the active session's `{captureId, shopId,
 * itemId, createdAt}` as soon as one response says `active: true`, or
 * `null` once every attempt has come back inactive/absent — meaning there
 * is genuinely no capture session for this tab, and the caller must do
 * nothing further (task section 16 N/O/P).
 */
export async function findActiveSessionWithRetry({
  sendMessage,
  attempts = QUERY_RETRY_ATTEMPTS,
  delayMs = QUERY_RETRY_DELAY_MS,
  sleep = defaultSleep,
}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await sendMessage({ type: "CAPTURE_QUERY" });

    if (response && response.active) {
      return {
        captureId: response.captureId,
        shopId: response.shopId,
        itemId: response.itemId,
        createdAt: response.createdAt,
        queueItemId: response.queueItemId ?? null,
      };
    }

    if (attempt < attempts - 1) {
      await sleep(delayMs);
    }
  }

  return null;
}

/**
 * Polls `decide(elapsedMs)` every `intervalMs` (plus one immediate call)
 * until it returns a decision whose `status` is not `"pending"`, then stops
 * the interval and calls `onTerminal(decision)` exactly once. Returns a
 * `stop()` handle the caller can use to cancel early (e.g. on
 * `visibilitychange`/unload — not required, just available).
 */
export function startCaptureLoop({ session, decide, now = Date.now, intervalMs = 400, setIntervalFn = setInterval, clearIntervalFn = clearInterval, onTerminal }) {
  let stopped = false;
  let intervalId = null;

  const tick = () => {
    if (stopped) {
      return;
    }

    const elapsedMs = now() - session.createdAt;
    const decision = decide(elapsedMs);

    if (!decision || decision.status === "pending") {
      return;
    }

    stopped = true;

    if (intervalId !== null) {
      clearIntervalFn(intervalId);
    }

    onTerminal(decision);
  };

  intervalId = setIntervalFn(tick, intervalMs);
  tick();

  return () => {
    stopped = true;

    if (intervalId !== null) {
      clearIntervalFn(intervalId);
    }
  };
}

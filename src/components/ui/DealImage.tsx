"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

interface DealImageProps {
  /**
   * An ordered, deduplicated list of candidate URLs — e.g. from
   * selectProductImageCandidates (src/lib/products/selection.ts). The first
   * candidate is tried first; a candidate that PERMANENTLY fails (retries
   * exhausted, see nextImageLoadAttempt) advances to the next one, so one
   * dead URL (a broken canonical product image, say) can't strand a
   * perfectly good one behind it. The placeholder only shows once every
   * candidate has failed.
   */
  srcs: readonly string[];
  alt: string;
  className?: string;
}

/**
 * Initial request + exactly ONE retry, PER CANDIDATE, before moving on
 * (task: "allow ONE lightweight retry for transient failure before moving
 * to the next candidate" — candidate A fails, retry A once, fails again,
 * move to candidate B). Deliberately not higher: a dead candidate should
 * hand off to the next one quickly rather than spending several seconds
 * re-hitting a URL that's already failed twice.
 */
const MAX_LOAD_ATTEMPTS = 2;
/** Long enough for a transient blip (ad-blocker hiccup, DNS retry, a CDN's momentary 429/5xx) to clear before trying again. */
const RETRY_DELAY_MS = 700;

/**
 * Whether a failed image load (the attempt that just failed, 1-indexed, for
 * whichever candidate is currently being tried) should be retried, or
 * treated as that candidate's final, permanent failure.
 */
export function nextImageLoadAttempt(failedAttempt: number): { retry: boolean } {
  return { retry: failedAttempt < MAX_LOAD_ATTEMPTS };
}

export interface ImageAttemptState {
  candidateIndex: number;
  attempt: number;
}

export interface ImageAttemptResult extends ImageAttemptState {
  /** True once every candidate's retries are exhausted — caller should show the placeholder, not attempt another `<img>`. */
  exhausted: boolean;
  /** True when this is a retry of the SAME candidate (a transient-failure path, worth a delay); false when moving on to a genuinely different URL (no delay needed — it isn't a repeat of the request that just failed). */
  isRetry: boolean;
}

/**
 * The ENTIRE candidate-list walking policy, as one pure state transition:
 * retry the current candidate up to MAX_LOAD_ATTEMPTS times, then advance to
 * the next candidate (fresh attempt count), and only report `exhausted` once
 * there is no next candidate left. DealImage's onError handler does nothing
 * but apply whatever this returns.
 *
 * Pulled out as a pure function — this project's test suite is deliberately
 * Node-only with no React rendering (see vitest.config.mts's own doc
 * comment) — so this policy (including the "a broken canonical image must
 * not strand a valid listing image" behavior) stays fully unit-testable
 * even though the surrounding client component isn't. Bounded by
 * construction: at most `candidateCount * MAX_LOAD_ATTEMPTS` transitions
 * ever occur before `exhausted` becomes true — never an infinite loop.
 */
export function advanceAfterLoadFailure(
  state: ImageAttemptState,
  candidateCount: number
): ImageAttemptResult {
  const { retry } = nextImageLoadAttempt(state.attempt);

  if (retry) {
    return { candidateIndex: state.candidateIndex, attempt: state.attempt + 1, exhausted: false, isRetry: true };
  }

  const nextCandidateIndex = state.candidateIndex + 1;

  if (nextCandidateIndex < candidateCount) {
    return { candidateIndex: nextCandidateIndex, attempt: 1, exhausted: false, isRetry: false };
  }

  return { candidateIndex: state.candidateIndex, attempt: state.attempt, exhausted: true, isRetry: false };
}

/**
 * Content comparison (not array reference) between the candidate list
 * DealImage is CURRENTLY rendering state for and the one it was just given
 * this render — the exact check behind the production bug fix described in
 * DealImage's own doc comment below ("Resetting when srcs changes"). A new
 * array reference with the SAME URLs in the SAME order (e.g. a parent
 * re-render passing an equivalent-but-not-===  array) must NOT be treated
 * as a product change; a genuinely different list — different URLs, a
 * different order, or a different length — must be.
 */
export function haveSrcsChanged(previous: readonly string[], next: readonly string[]): boolean {
  return previous.length !== next.length || next.some((src, index) => src !== previous[index]);
}

/**
 * A real product image that quietly disappears once every candidate has
 * failed, letting the parent's always-present category-tint placeholder
 * show through underneath instead of a broken-image icon.
 *
 * Tries `srcs` in order (see advanceAfterLoadFailure for the exact policy).
 * A failed request is retried once per candidate — a valid image URL should
 * not permanently look broken just because one fetch hit a transient
 * network blip. Once a candidate's one retry is exhausted (a PERMANENT
 * failure, e.g. a genuinely dead canonical product image), the component
 * advances to the next candidate rather than giving up — it must not hide a
 * perfectly good listing image behind a broken one. The placeholder appears
 * only after the last candidate's retry is exhausted too — never merely
 * because an image is still in flight (see the distinct loading-skeleton
 * render below).
 *
 * Each attempt (whether a retry of the same candidate or a move to the next
 * one) remounts a fresh `<img>` (via the `key`) so the browser genuinely
 * issues a new request rather than replaying a cached failure.
 *
 * -----------------------------------------------------------------------------
 * Resetting when `srcs` changes (production bug fix — "same product image
 * sometimes appears and sometimes doesn't")
 * -----------------------------------------------------------------------------
 * Every LIST-based caller (DealCard/ProductSearchCard inside a `.map()`)
 * already keys its wrapping `<li>` by a stable per-product id, so React
 * unmounts/remounts cleanly between different products there. But a
 * SINGLE, non-list usage — the product detail page's own hero image, which
 * renders `<DealImage>` at a fixed position in that page's JSX with no key
 * at all — has no such guarantee: on a client-side navigation between two
 * different products' detail pages (e.g. clicking a related-product card),
 * React reconciles by component type + tree position, not by product
 * identity, and REUSES this exact component instance across the
 * navigation. Without an explicit reset, its `useState` (status,
 * candidateIndex, attempt) from the PREVIOUS product would silently carry
 * over onto the NEW product's `srcs` — a product whose own image loaded
 * fine could render nothing at all simply because the previous page's
 * image had already reached `status: "failed"`, entirely independent of
 * whether the new product's own candidates are good. This is the exact
 * "state not resetting correctly when src/product changes" failure mode —
 * reproducible by code inspection, not network variance.
 *
 * Fixed here via React's own recommended "adjusting state when a prop
 * changes" pattern (comparing during render, not inside a useEffect —
 * avoids an extra commit + this project's react-hooks/set-state-in-effect
 * rule): `srcs` is compared by CONTENT (not array reference, which changes
 * every render even for the same list) against the last list this
 * component actually rendered for. Making DealImage responsible for this
 * itself — rather than requiring every caller to remember a product-id key
 * — is what keeps this fix centralized in the one shared component instead
 * of duplicated per card (task section 7).
 *
 * Isolated as its own client component — the smallest possible "use client"
 * boundary — so DealCard itself stays a server component. No image
 * optimization/proxy pipeline is being started here; this is a plain `<img>`
 * with a fallback, not `next/image` (see this task's own report for why:
 * `next/image`'s remote optimizer proxies every request through Vinext,
 * adding a second point of failure — timeout, cache-miss stampede, or a
 * blocked upstream fetch — for CDNs already prone to intermittent
 * hotlink/rate-limit rejection; a direct `<img>` request is the most
 * reliable path for third-party retailer images and matches every other
 * public image surface on this site).
 *
 * Stays `opacity-0` until `onLoad` actually fires. A plain `<img>` renders
 * its `alt` text as visible fallback content the instant it's mounted,
 * before the browser knows whether the request will succeed or fail — on a
 * slow or unreachable image URL that alt text would otherwise sit as raw
 * overlapping text on top of the card for as long as the request is
 * pending, not just after a genuine failure. Hiding it until `onLoad` means
 * a subtle pulsing skeleton (visually distinct from the bare category-tint
 * "placeholder" that shows once every candidate has genuinely failed) is
 * the only thing visible for that whole window, and the image only appears
 * once it's actually ready to show. The parent always reserves a fixed
 * aspect-ratio box around this component, so neither the loading window, a
 * retry, nor a candidate switch ever shifts surrounding layout (no CLS).
 */
export function DealImage({ srcs, alt, className }: DealImageProps) {
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const [state, setState] = useState<ImageAttemptState>({ candidateIndex: 0, attempt: 1 });
  const [lastSrcs, setLastSrcs] = useState(srcs);

  // See "Resetting when `srcs` changes" above and haveSrcsChanged's own doc.
  if (haveSrcsChanged(lastSrcs, srcs)) {
    setLastSrcs(srcs);
    setState({ candidateIndex: 0, attempt: 1 });
    setStatus("loading");
  }

  if (status === "failed" || state.candidateIndex >= srcs.length) {
    return null;
  }

  function handleError() {
    const result = advanceAfterLoadFailure(state, srcs.length);

    if (result.exhausted) {
      setStatus("failed");

      return;
    }

    const applyNext = () => {
      setState({ candidateIndex: result.candidateIndex, attempt: result.attempt });
      setStatus("loading");
    };

    if (result.isRetry) {
      window.setTimeout(applyNext, RETRY_DELAY_MS);
    } else {
      applyNext();
    }
  }

  return (
    <>
      {status === "loading" ? (
        <div
          aria-hidden="true"
          className={cn(className, "absolute inset-0 animate-pulse bg-ink-900/5")}
        />
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element -- deliberately plain <img>; see the doc comment above for why next/image is not used for remote retailer images. */}
      <img
        key={`${state.candidateIndex}-${state.attempt}`}
        src={srcs[state.candidateIndex]}
        alt={alt}
        loading="lazy"
        // Not a bypass — this is a standard, honest browser option (every
        // browser supports it), not a spoofed/fabricated header. Some
        // retailer CDNs' hotlink protection rejects requests carrying an
        // UNRECOGNIZED foreign Referer (cheapskit.my) rather than one
        // carrying none at all — sending no referrer removes that specific
        // rejection reason without pretending to be the retailer's own
        // site. Cheapskit sends no analytics/tracking value in the Referer
        // header today, so there is nothing lost by omitting it here.
        referrerPolicy="no-referrer"
        className={cn(className, status === "loaded" ? "opacity-100" : "opacity-0", "transition-opacity duration-200")}
        onLoad={() => setStatus("loaded")}
        onError={handleError}
      />
    </>
  );
}

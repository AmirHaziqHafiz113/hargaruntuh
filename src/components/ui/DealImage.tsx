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

/** Initial request + this many retries, PER CANDIDATE, before moving on. */
const MAX_LOAD_ATTEMPTS = 3;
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
 * A real product image that quietly disappears once every candidate has
 * failed, letting the parent's always-present category-tint placeholder
 * show through underneath instead of a broken-image icon.
 *
 * Tries `srcs` in order (see advanceAfterLoadFailure for the exact policy).
 * A failed request is retried a couple of times per candidate — a valid
 * image URL should not permanently look broken just because one fetch hit a
 * transient network blip. Once a candidate's retries are exhausted (a
 * PERMANENT failure, e.g. a genuinely dead canonical product image), the
 * component advances to the next candidate rather than giving up — it must
 * not hide a perfectly good listing image behind a broken one. The
 * placeholder appears only after the last candidate's retries are exhausted
 * too.
 *
 * Each attempt (whether a retry of the same candidate or a move to the next
 * one) remounts a fresh `<img>` (via the `key`) so the browser genuinely
 * issues a new request rather than replaying a cached failure.
 *
 * Isolated as its own client component — the smallest possible "use client"
 * boundary — so DealCard itself stays a server component. No image
 * optimization/proxy pipeline is being started here; this is a plain `<img>`
 * with a fallback, not `next/image`.
 *
 * Stays `opacity-0` until `onLoad` actually fires. A plain `<img>` renders
 * its `alt` text as visible fallback content the instant it's mounted,
 * before the browser knows whether the request will succeed or fail — on a
 * slow or unreachable image URL that alt text would otherwise sit as raw
 * overlapping text on top of the card for as long as the request is
 * pending, not just after a genuine failure. Hiding it until `onLoad` means
 * the category-tint placeholder is the only thing visible for that whole
 * window, and the image only appears once it's actually ready to show. The
 * parent always reserves a fixed aspect-ratio box around this component, so
 * neither the loading window, a retry, nor a candidate switch ever shifts
 * surrounding layout (no CLS).
 */
export function DealImage({ srcs, alt, className }: DealImageProps) {
  const [status, setStatus] = useState<"loading" | "loaded" | "failed">("loading");
  const [state, setState] = useState<ImageAttemptState>({ candidateIndex: 0, attempt: 1 });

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
    // eslint-disable-next-line @next/next/no-img-element -- deliberately plain <img>; no remote-image pipeline yet.
    <img
      key={`${state.candidateIndex}-${state.attempt}`}
      src={srcs[state.candidateIndex]}
      alt={alt}
      loading="lazy"
      className={cn(className, status === "loaded" ? "opacity-100" : "opacity-0", "transition-opacity duration-200")}
      onLoad={() => setStatus("loaded")}
      onError={handleError}
    />
  );
}

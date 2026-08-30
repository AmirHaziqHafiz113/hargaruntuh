"use client";

import { useEffect } from "react";

/**
 * Route-level error boundary for every /admin/* page. Added after a
 * production incident where authenticated admin requests returned a bare
 * 500 with no actionable signal in `wrangler tail` — the Worker itself
 * never threw (the tail outcome read "Ok"), because Next caught an
 * internal Server Component render error and formatted the 500 response
 * before any boundary like this one existed to observe it. (That specific
 * incident's root cause — a non-serializable prop crossing the Server ->
 * Client boundary — is fixed at the source; see AdminShell.tsx's doc
 * comment.) This boundary exists so the *next* unexpected admin render
 * error is visible and diagnosable instead of a black box.
 *
 * `error.digest` correlates to server-side logs; `error.message` is
 * already redacted to a generic string in production for Server Component
 * errors (see node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/error.md),
 * so logging either is safe — never the raw thrown object, which could
 * carry request/auth internals depending on where it originated.
 */
export default function AdminError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error("[admin-shell]", { stage: "render", digest: error.digest, safeMessage: error.message });
  }, [error]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <h2 className="text-lg font-bold text-ink-900">Something went wrong</h2>
      <p className="max-w-md text-sm text-ink-500">
        This admin page failed to render.
        {error.digest ? ` Reference: ${error.digest}` : ""}
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
      >
        Try again
      </button>
    </div>
  );
}

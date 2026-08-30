import type { AdminImportErrorRow } from "@/lib/admin/imports/types";
import { formatDateTime } from "@/lib/format";

interface AdminImportErrorsTableProps {
  errors: AdminImportErrorRow[];
}

/**
 * Renders `payload` as plain text only (JSON.stringify inside a `<pre>` text
 * node — React escapes text content by default, never dangerouslySetInnerHTML).
 * `payload` is the ingestion engine's own safe diagnostic snapshot, but this
 * component treats it as untrusted display content regardless.
 */
export function AdminImportErrorsTable({ errors }: AdminImportErrorsTableProps) {
  if (errors.length === 0) {
    return <p className="text-sm text-ink-500">No errors recorded for this run.</p>;
  }

  return (
    <div className="space-y-3">
      {errors.map((error) => (
        <div key={error.id} className="rounded-lg border border-line bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
            <span className="tabular-nums">{formatDateTime(error.createdAt)}</span>
            {error.errorCode ? (
              <span className="rounded-md bg-danger-50 px-2 py-0.5 font-semibold text-danger-700 ring-1 ring-inset ring-danger-600/20">
                {error.errorCode}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-medium text-ink-900">{error.message}</p>
          {error.externalReference ? (
            <p className="mt-1 text-xs text-ink-500">Reference: {error.externalReference}</p>
          ) : null}
          {error.payload ? (
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-canvas p-2 text-xs text-ink-700">
              {JSON.stringify(error.payload, null, 2)}
            </pre>
          ) : null}
        </div>
      ))}
    </div>
  );
}

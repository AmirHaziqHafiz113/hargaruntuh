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
    return <p className="text-sm text-ink-500">Tiada ralat direkodkan untuk larian ini.</p>;
  }

  return (
    <div className="space-y-3">
      {errors.map((error) => (
        <div key={error.id} className="rounded-lg border border-line bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
            <span className="tabular-nums">{formatDateTime(error.createdAt)}</span>
            {error.errorCode ? (
              <span className="rounded-md bg-red-50 px-2 py-0.5 font-semibold text-red-700 ring-1 ring-inset ring-red-200">
                {error.errorCode}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm font-medium text-ink-900">{error.message}</p>
          {error.externalReference ? (
            <p className="mt-1 text-xs text-ink-500">Rujukan: {error.externalReference}</p>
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

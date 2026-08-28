"use client";

/**
 * Client island for /admin/imports/feed-preview. Two explicit steps, per the
 * task's own required flow (upload -> detect headers -> map columns ->
 * preview -> validation errors):
 *
 *   1. "Detect Headers" -- uploads the file, parses it, shows the columns
 *      found. No mapping is guessed for the admin (see the task's own "no
 *      fake auto-detection" requirement) -- every select below starts on
 *      "-- not mapped --".
 *   2. "Preview" -- re-submits the SAME File object (held in this
 *      component's state) together with the admin's chosen mapping, and
 *      renders the dry-run result.
 *
 * The file is never persisted server-side between these two steps (or at
 * all) -- see src/operations/imports/feed-preview.ts's own doc. Both server
 * calls are plain "use server" functions invoked directly (not via
 * <form action>), which is what lets both steps share one selected File
 * without ever needing a server-side upload cache: the browser keeps the
 * File in memory in `file` state, and each step builds its own fresh
 * FormData from it.
 */

import { useState, useTransition } from "react";
import type { ChangeEvent } from "react";

import {
  isNumericShopeeFeedField,
  REQUIRED_SHOPEE_FEED_FIELDS,
  SHOPEE_FEED_LOGICAL_FIELDS,
  type ShopeeFeedColumnMapping,
  type ShopeeFeedLogicalField,
} from "@/ingestion/adapters/shopee-my/feed";
import { detectFeedHeadersAction, previewFeedAction } from "@/lib/admin/imports/feed-preview-actions";
import {
  FEED_FORMAT_OPTIONS,
  IDLE_FEED_HEADERS_STATE,
  IDLE_FEED_PREVIEW_STATE,
  type FeedHeadersActionState,
  type FeedPreviewActionState,
  type FeedPreviewRowView,
} from "@/lib/admin/imports/feed-preview-types";

const FIELD_LABELS: Record<ShopeeFeedLogicalField, string> = {
  itemId: "Item ID",
  shopId: "Shop ID",
  modelId: "Model / Variant ID",
  title: "Tajuk",
  shopName: "Nama Kedai",
  productUrl: "URL Produk",
  imageUrl: "URL Imej",
  affiliateUrl: "URL Affiliate",
  category: "Kategori",
  currentPrice: "Harga Semasa",
  originalPrice: "Harga Asal",
  rating: "Rating",
  reviewCount: "Bilangan Ulasan",
  soldCount: "Bilangan Terjual",
  stockStatus: "Status Stok",
  sourceTimestamp: "Cap Masa Sumber",
};

const REQUIRED_FIELD_SET = new Set<string>(REQUIRED_SHOPEE_FEED_FIELDS);

function badgeClass(outcome: FeedPreviewRowView["outcome"]): string {
  return outcome === "accepted"
    ? "rounded-md bg-save-50 px-2 py-0.5 font-semibold text-save-700 ring-1 ring-inset ring-save-200"
    : "rounded-md bg-red-50 px-2 py-0.5 font-semibold text-red-700 ring-1 ring-inset ring-red-200";
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-xs text-ink-500">{label}</p>
      <p className="text-2xl font-extrabold tabular-nums text-ink-900">{value.toLocaleString("ms-MY")}</p>
    </div>
  );
}

export function AdminFeedPreviewForm() {
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<string>("");
  const [mapping, setMapping] = useState<ShopeeFeedColumnMapping>({});
  const [headersState, setHeadersState] = useState<FeedHeadersActionState>(IDLE_FEED_HEADERS_STATE);
  const [previewState, setPreviewState] = useState<FeedPreviewActionState>(IDLE_FEED_PREVIEW_STATE);
  const [isDetecting, startDetect] = useTransition();
  const [isPreviewing, startPreview] = useTransition();

  function buildFormData(selectedFile: File): FormData {
    const data = new FormData();

    data.set("file", selectedFile);

    if (format.length > 0) {
      data.set("format", format);
    }

    return data;
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>): void {
    const selected = event.target.files?.[0] ?? null;

    setFile(selected);
    setHeadersState(IDLE_FEED_HEADERS_STATE);
    setPreviewState(IDLE_FEED_PREVIEW_STATE);
    setMapping({});
  }

  function handleDetectHeaders(): void {
    if (!file) {
      return;
    }

    const formData = buildFormData(file);

    startDetect(async () => {
      const result = await detectFeedHeadersAction(IDLE_FEED_HEADERS_STATE, formData);

      setHeadersState(result);
      setPreviewState(IDLE_FEED_PREVIEW_STATE);
      setMapping({});
    });
  }

  function handlePreview(): void {
    if (!file) {
      return;
    }

    const formData = buildFormData(file);

    formData.set("mapping", JSON.stringify(mapping));

    startPreview(async () => {
      const result = await previewFeedAction(IDLE_FEED_PREVIEW_STATE, formData);

      setPreviewState(result);
    });
  }

  const headers = headersState.status === "ok" ? headersState.headers : [];
  const canPreview = headersState.status === "ok" && file !== null;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">1. Muat Naik Fail</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="feed-file" className="mb-1 block text-xs font-medium text-ink-500">
              Fail Feed (CSV, TSV, JSON, NDJSON)
            </label>
            <input
              id="feed-file"
              type="file"
              accept=".csv,.tsv,.json,.ndjson,.jsonl"
              onChange={handleFileChange}
              className="block text-sm text-ink-700"
            />
          </div>

          <div>
            <label htmlFor="feed-format" className="mb-1 block text-xs font-medium text-ink-500">
              Format (pilihan)
            </label>
            <select
              id="feed-format"
              value={format}
              onChange={(event) => setFormat(event.target.value)}
              className="h-10 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
            >
              <option value="">Auto-kesan daripada nama fail</option>
              {FEED_FORMAT_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleDetectHeaders}
            disabled={!file || isDetecting}
            className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            {isDetecting ? "Menghantar..." : "Kesan Lajur"}
          </button>
        </div>

        {headersState.status === "error" ? <p className="mt-3 text-sm text-red-600">{headersState.message}</p> : null}

        {headersState.status === "ok" ? (
          <div className="mt-3 space-y-1 text-sm text-ink-700">
            <p>
              Fail: <span className="font-medium text-ink-900">{headersState.fileName}</span> ({headersState.format.toUpperCase()})
            </p>
            <p>
              {headersState.parsedRowCount} baris data dikesan
              {headersState.truncated ? " (dipotong pada had baris maksimum)" : ""}.
            </p>
            {headersState.parseErrorCount > 0 ? (
              <p className="text-amber-700">{headersState.parseErrorCount} baris tidak dapat dihurai (lihat di bawah).</p>
            ) : null}
          </div>
        ) : null}
      </div>

      {headersState.status === "ok" ? (
        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="mb-1 text-sm font-semibold text-ink-900">2. Petakan Lajur</h2>
          <p className="mb-3 text-xs text-ink-500">
            Setiap medan mesti dipetakan secara eksplisit -- tiada tekaan automatik. Medan bertanda * wajib dipetakan.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SHOPEE_FEED_LOGICAL_FIELDS.map((field) => (
              <div key={field}>
                <label htmlFor={`map-${field}`} className="mb-1 block text-xs font-medium text-ink-500">
                  {FIELD_LABELS[field]}
                  {REQUIRED_FIELD_SET.has(field) ? " *" : ""}
                  {isNumericShopeeFeedField(field) ? " (nombor)" : ""}
                </label>
                <select
                  id={`map-${field}`}
                  value={mapping[field] ?? ""}
                  onChange={(event) =>
                    setMapping((previous) => ({ ...previous, [field]: event.target.value || undefined }))
                  }
                  className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
                >
                  <option value="">-- tidak dipetakan --</option>
                  {headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handlePreview}
            disabled={!canPreview || isPreviewing}
            className="mt-4 inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            {isPreviewing ? "Menganalisis..." : "Pratonton"}
          </button>
        </div>
      ) : null}

      {previewState.status === "error" ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{previewState.message}</p>
      ) : null}

      {previewState.status === "ok" && previewState.mappingIssues.length > 0 ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <h2 className="mb-2 text-sm font-semibold text-red-800">Pemetaan Tidak Sah</h2>
          <ul className="list-inside list-disc space-y-1 text-sm text-red-700">
            {previewState.mappingIssues.map((issue, index) => (
              <li key={index}>{issue.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {previewState.status === "ok" && previewState.mappingIssues.length === 0 ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-line bg-surface p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink-900">Ringkasan Dry-Run</h2>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <StatTile label="Jumlah Baris" value={previewState.summary.totalRows} />
              <StatTile label="Sah" value={previewState.summary.accepted} />
              <StatTile label="Tidak Sah" value={previewState.summary.rejected} />
              <StatTile label="Identiti Berganda" value={previewState.summary.duplicateRowCount} />
              <StatTile label="Kumpulan Varian" value={previewState.summary.variantGroupCount} />
              <StatTile label="Medan Wajib Hilang" value={previewState.summary.missingRequiredFieldRows} />
              <StatTile label="URL Tidak Sah" value={previewState.summary.malformedUrlRows} />
              <StatTile label="Harga Tidak Sah" value={previewState.summary.malformedPriceRows} />
            </div>
          </div>

          {previewState.parseErrorCount > 0 ? (
            <div className="rounded-xl border border-line bg-surface p-4">
              <h2 className="mb-2 text-sm font-semibold text-ink-900">
                Ralat Penghuraian ({previewState.parseErrorCount})
              </h2>
              <ul className="space-y-1 text-xs text-ink-700">
                {previewState.parseErrors.map((error, index) => (
                  <li key={index}>
                    {error.row !== null ? `Baris ${error.row}: ` : ""}
                    {error.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rounded-xl border border-line bg-surface p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink-900">
              Rekod Dinormalisasi (menunjukkan {previewState.rows.length} pertama)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-ink-500">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Identiti</th>
                    <th className="py-2 pr-3">Tajuk</th>
                    <th className="py-2 pr-3">Harga</th>
                    <th className="py-2 pr-3">Sebab</th>
                  </tr>
                </thead>
                <tbody>
                  {previewState.rows.map((row) => (
                    <tr key={row.index} className="border-b border-line/50 align-top">
                      <td className="py-2 pr-3 tabular-nums text-ink-500">{row.index}</td>
                      <td className="py-2 pr-3">
                        <span className={badgeClass(row.outcome)}>{row.outcome}</span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-xs text-ink-700">{row.identity ?? "—"}</td>
                      <td className="py-2 pr-3 text-ink-900">{row.normalized?.title ?? "—"}</td>
                      <td className="py-2 pr-3 tabular-nums text-ink-700">
                        {row.normalized ? `${row.normalized.currency} ${row.normalized.currentPrice}` : "—"}
                      </td>
                      <td className="py-2 pr-3 text-xs text-ink-700">
                        {row.message ? <p>{row.message}</p> : null}
                        {row.issues && row.issues.length > 0 ? (
                          <ul className="list-inside list-disc">
                            {row.issues.map((issue, issueIndex) => (
                              <li key={issueIndex}>
                                {issue.field}: {issue.code}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

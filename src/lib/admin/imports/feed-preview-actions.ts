"use server";

/**
 * Server Actions backing /admin/imports/feed-preview. Each independently
 * calls requireAdmin() as its first step, same convention as
 * src/lib/admin/imports/actions.ts -- a Server Action is its own entry
 * point and must never rely solely on the page that happened to render its
 * trigger. Everything else is delegated to
 * src/operations/imports/feed-preview.ts, which owns the actual
 * parse/map/dry-run logic and never touches the database.
 *
 * Both actions accept a raw uploaded `File` via FormData -- the one place in
 * this admin surface that reads untrusted binary input -- and otherwise
 * treat every field as untrusted (mapping JSON is parsed defensively, never
 * trusted to already match ShopeeFeedColumnMapping's shape).
 */

import { SHOPEE_FEED_LOGICAL_FIELDS, type ShopeeFeedColumnMapping } from "@/ingestion/adapters/shopee-my/feed";
import { requireAdmin } from "@/lib/auth/admin";
import { detectFeedHeaders, runFeedPreview } from "@/operations/imports/feed-preview";

import type { FeedHeadersActionState, FeedPreviewActionState } from "./feed-preview-types";

const NO_FILE_HEADERS_STATE: FeedHeadersActionState = { status: "error", message: "Sila pilih fail untuk dimuat naik." };
const NO_FILE_PREVIEW_STATE: FeedPreviewActionState = { status: "error", message: "Sila pilih fail untuk dimuat naik." };
const INVALID_MAPPING_STATE: FeedPreviewActionState = { status: "error", message: "Pemetaan lajur tidak sah." };

const LOGICAL_FIELD_SET = new Set<string>(SHOPEE_FEED_LOGICAL_FIELDS);

/** Defensive parse of the client-supplied mapping JSON -- never trusts it to already be a well-formed ShopeeFeedColumnMapping. Unknown keys/non-string values are dropped rather than rejected outright, since validateShopeeFeedMapping() (called next, inside runFeedPreview) already reports a proper per-field issue for anything actually missing. */
function parseMapping(raw: FormDataEntryValue | null): ShopeeFeedColumnMapping | null {
  if (typeof raw !== "string") {
    return {};
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const mapping: ShopeeFeedColumnMapping = {};

  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (LOGICAL_FIELD_SET.has(key) && typeof value === "string" && value.trim().length > 0) {
      mapping[key as keyof ShopeeFeedColumnMapping] = value;
    }
  }

  return mapping;
}

function readRequestedFormat(formData: FormData): string | null {
  const raw = formData.get("format");

  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

export async function detectFeedHeadersAction(
  _prevState: FeedHeadersActionState,
  formData: FormData
): Promise<FeedHeadersActionState> {
  await requireAdmin();

  const file = formData.get("file");

  if (!(file instanceof File)) {
    return NO_FILE_HEADERS_STATE;
  }

  return detectFeedHeaders(file, readRequestedFormat(formData));
}

export async function previewFeedAction(
  _prevState: FeedPreviewActionState,
  formData: FormData
): Promise<FeedPreviewActionState> {
  await requireAdmin();

  const file = formData.get("file");

  if (!(file instanceof File)) {
    return NO_FILE_PREVIEW_STATE;
  }

  const mapping = parseMapping(formData.get("mapping"));

  if (mapping === null) {
    return INVALID_MAPPING_STATE;
  }

  return runFeedPreview(file, readRequestedFormat(formData), mapping);
}

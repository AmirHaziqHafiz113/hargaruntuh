/**
 * Reusable metadata-building helpers for public pages — canonical URLs,
 * conservative indexing for filter/sort/page variants, and OpenGraph/Twitter
 * defaults. Pure — no database, no Next.js request APIs — every page still
 * supplies its own already-localized title/description text (from
 * src/i18n/messages/*); this module only shapes the surrounding metadata
 * fields consistently.
 *
 * Never invents marketing claims, savings, ratings or prices — callers pass
 * in text/data they already have; this module only assembles it into the
 * shapes Metadata/OpenGraph/Twitter expect.
 */

import type { Metadata } from "next";

import { siteConfig } from "@/config/site";

import { absoluteUrl } from "./site-url";

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * A safe, absolute http(s) image URL, or `undefined` — never a relative
 * path (OpenGraph/Twitter/JSON-LD images must be absolute) and never a
 * malformed or unsafe one. Used everywhere this module or a page needs to
 * decide whether an image is trustworthy enough to advertise.
 */
export function safeImageUrl(raw: string | null | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }

  const trimmed = raw.trim();

  return trimmed.length > 0 && isHttpUrl(trimmed) ? trimmed : undefined;
}

/** `Metadata.alternates.canonical` for `path` — always the app's fixed production origin (see site-url.ts), never request-Host-derived. */
export function canonicalAlternates(path: string): NonNullable<Metadata["alternates"]> {
  return { canonical: absoluteUrl(path) };
}

/**
 * For a filtered/sorted/paginated listing variant: still crawlable (never
 * blocks navigation/link discovery) but excluded from the index — Google
 * should primarily index the clean landing URL, not every query-string
 * permutation. Callers still set `alternates.canonical` to that clean route
 * alongside this (see canonicalAlternates) so the signal is consistent both
 * ways.
 */
export const NOINDEX_FOLLOW: NonNullable<Metadata["robots"]> = { index: false, follow: true };

/**
 * True when `searchParams` (as resolved from a page's `PageProps`) carries
 * ANY query parameter at all. Deliberately not "does it carry a KNOWN
 * filter param" — any query string at all (including one this app doesn't
 * even recognize) means the current URL is not the page's own clean,
 * canonical form, so the conservative choice is to keep it out of the
 * index rather than enumerate every current and future filter/sort key by
 * name.
 */
export function hasQueryParams(searchParams: Record<string, string | string[] | undefined>): boolean {
  return Object.keys(searchParams).length > 0;
}

export interface OpenGraphInput {
  title: string;
  description: string;
  path: string;
  imageUrl?: string | null;
}

/** Shared OpenGraph shape: siteName, canonical url, and an image only when it's actually a safe, absolute http(s) URL. */
export function buildOpenGraph(input: OpenGraphInput): NonNullable<Metadata["openGraph"]> {
  const image = safeImageUrl(input.imageUrl);

  return {
    title: input.title,
    description: input.description,
    url: absoluteUrl(input.path),
    siteName: siteConfig.name,
    type: "website",
    ...(image ? { images: [{ url: image }] } : {}),
  };
}

export interface TwitterInput {
  title: string;
  description: string;
  imageUrl?: string | null;
}

/**
 * Next's `Metadata["twitter"]` type is a union of several card shapes
 * (summary, summary_large_image, player, app) whose only common field is
 * `title`/`description` — a function returning that wide union directly
 * would make `.card`/`.images` inaccessible to callers without a manual
 * narrowing check. This is the concrete shape buildTwitter always produces
 * (summary or summary_large_image), structurally assignable to
 * `Metadata["twitter"]` wherever it's actually used in page metadata.
 */
export interface TwitterCardMetadata {
  card: "summary" | "summary_large_image";
  title: string;
  description: string;
  images?: string[];
}

/** `summary_large_image` when a safe image is available, `summary` otherwise — never a card type promising an image Cheapskit isn't sure is safe to serve. */
export function buildTwitter(input: TwitterInput): TwitterCardMetadata {
  const image = safeImageUrl(input.imageUrl);

  return {
    card: image ? "summary_large_image" : "summary",
    title: input.title,
    description: input.description,
    ...(image ? { images: [image] } : {}),
  };
}

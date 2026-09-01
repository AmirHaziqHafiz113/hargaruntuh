/**
 * Cheap deterministic prefilter (Part F) — never spend DeepSeek tokens on
 * obvious junk. Pure, no database, no network.
 *
 * Reuses matchesNegativeRouteSignal (discovery/classify.ts) for the
 * informational/utility route tokens it already knows (terms, faq, privacy,
 * contact, warranty, blog, article, ...) — the SAME list
 * assess-watch-target.ts's deterministic gate trusts, so a page rejected
 * here would very likely fail that gate later anyway. Part F additionally
 * names a few junk tokens that list doesn't cover (login/account/cart/
 * checkout/support/careers/press-releases) — those are scout-local, never
 * added to the shared classify.ts list, since they are about "not worth an
 * AI call" rather than "not a watch target".
 */

import { matchesNegativeRouteSignal } from "@/ingestion/adapters/web-crawl/discovery/classify";
import { isWithinSourceRootPath, isWithinSourceScope, normalizeCandidateUrl } from "@/ingestion/adapters/web-crawl/discovery/url";
import type { DiscoveredPageRow } from "@/ingestion/adapters/web-crawl/discovery/repository";

import { MAX_AI_SCOUT_CANDIDATES } from "./config";

const SCOUT_ONLY_JUNK_TOKENS = [
  "login",
  "signin",
  "sign-in",
  "register",
  "account",
  "cart",
  "checkout",
  "support",
  "careers",
  "career",
  "press",
  "newsroom",
];
const SCOUT_ONLY_JUNK_PATTERN = new RegExp(`\\b(?:${SCOUT_ONLY_JUNK_TOKENS.join("|")})\\b`, "i");

function pathSegments(pathname: string): string {
  const lower = pathname.toLowerCase();

  return lower.endsWith("/") ? lower : `${lower}/`;
}

function isObviousJunk(pathname: string): boolean {
  return matchesNegativeRouteSignal(pathname) !== null || SCOUT_ONLY_JUNK_PATTERN.test(pathSegments(pathname));
}

/** Lower rank sorts first — sale-classified pages are the strongest "worth an AI look" signal, then category, then everything else (other/unknown). Product-classified rows are never passed in at all (the caller excludes them before this runs). */
function rankBucket(row: DiscoveredPageRow): number {
  if (row.pageType === "sale") return 0;
  if (row.pageType === "category") return 1;

  return 2;
}

export interface PrefilterScoutCandidatesInput {
  rows: DiscoveredPageRow[];
  sourceHostname: string;
  /**
   * The source's configured root path (e.g. "/my/" for a global retailer
   * onboarded as `https://www.asus.com/my/`, or "/" for a whole-hostname
   * retailer like Senheng) — see url.ts's isWithinSourceRootPath. Applied
   * here so a PREVIOUSLY stored out-of-scope row (e.g. a `/fr/` page
   * discovered before this source's scope was understood) is never sent to
   * DeepSeek again, without requiring any historical data cleanup (task's
   * own "do not delete discovered_pages rows" instruction).
   */
  rootPathname: string;
}

/**
 * Filters and ranks discovered-page rows into the bounded candidate set the
 * Scout will actually spend an AI call on. Never mutates or reorders beyond
 * what it returns; input order (newest-discovered-first, from
 * getDiscoveredPages) is preserved within each rank bucket.
 */
export function prefilterScoutCandidates(input: PrefilterScoutCandidatesInput): DiscoveredPageRow[] {
  const safe = input.rows.filter((row) => {
    const normalized = normalizeCandidateUrl(row.url, row.url);

    if (!normalized.ok) {
      return false;
    }

    if (!isWithinSourceScope(normalized.value.hostname, input.sourceHostname)) {
      return false;
    }

    if (!isWithinSourceRootPath(normalized.value.pathname, input.rootPathname)) {
      return false;
    }

    return !isObviousJunk(normalized.value.pathname);
  });

  const ranked = safe
    .map((row, index) => ({ row, index }))
    .sort((a, b) => rankBucket(a.row) - rankBucket(b.row) || a.index - b.index)
    .map((entry) => entry.row);

  return ranked.slice(0, MAX_AI_SCOUT_CANDIDATES);
}

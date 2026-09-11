/**
 * A small, deliberately non-standards-complete robots.txt boundary — just
 * enough to respect Disallow/Allow rules for our own user agent and to
 * discover declared Sitemap URLs (task item 4). Not a general-purpose
 * robots.txt library: no wildcard/`$`-anchor matching beyond a plain
 * prefix check, no crawl-delay handling, no host directive — those are
 * real gaps against the full RFC 9309 grammar, accepted deliberately
 * (task's own "do not build a giant standards-complete crawler library
 * unless necessary" instruction) since this only needs to be conservative,
 * never wrong in the permissive direction.
 */

import type { DiscoveryLimits } from "./config";
import type { FetchBudget } from "./fetch";
import { safeFetchText } from "./fetch";

const OUR_AGENT_TOKEN = "cheapskitbot";

interface RobotsRule {
  kind: "allow" | "disallow";
  path: string;
}

export type RobotsResult =
  /** robots.txt returned 404 — the RFC 9309 convention: no restrictions apply. */
  | { status: "allowed_all"; sitemaps: string[] }
  /** robots.txt was fetched and parsed successfully. */
  | { status: "parsed"; isAllowed: (path: string) => boolean; sitemaps: string[] }
  /**
   * robots.txt could not be confirmed either way (network error, timeout,
   * a non-404 error status, an oversized/unreadable body, budget
   * exhausted). The conservative, documented policy for this case: treat
   * the retailer as NOT safely crawlable this run — the caller stops
   * after this rather than guessing permissive or fabricating rules.
   */
  | { status: "unreachable" };

/**
 * Rules apply to the FIRST matching group only, in file order — a group
 * for our specific token (`cheapskitbot`) wins over `*` if both exist;
 * otherwise `*` is used. Groups for any other named agent are ignored
 * entirely, matching every real robots.txt parser's behavior.
 */
function selectApplicableGroup(lines: string[]): RobotsRule[] {
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.split("#")[0].trim();

    if (line.length === 0) {
      continue;
    }

    const separatorIndex = line.indexOf(":");

    if (separatorIndex === -1) {
      continue;
    }

    const directive = line.slice(0, separatorIndex).trim().toLowerCase();
    const value = line.slice(separatorIndex + 1).trim();

    if (directive === "user-agent") {
      // A NEW user-agent line immediately after another one continues the
      // same group (robots.txt allows multiple agents per rule block); a
      // user-agent line following a rule line starts a fresh group.
      if (current && current.rules.length > 0) {
        current = null;
      }

      if (!current) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }

      current.agents.push(value.toLowerCase());
    } else if (directive === "allow" || directive === "disallow") {
      if (!current) {
        continue;
      }

      if (value.length > 0 || directive === "disallow") {
        current.rules.push({ kind: directive, path: value });
      }
    }
  }

  const specific = groups.find((group) => group.agents.includes(OUR_AGENT_TOKEN));

  if (specific) {
    return specific.rules;
  }

  const wildcard = groups.find((group) => group.agents.includes("*"));

  return wildcard ? wildcard.rules : [];
}

function extractSitemaps(lines: string[]): string[] {
  const sitemaps: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.split("#")[0].trim();
    const separatorIndex = line.indexOf(":");

    if (separatorIndex === -1) {
      continue;
    }

    const directive = line.slice(0, separatorIndex).trim().toLowerCase();

    if (directive === "sitemap") {
      const value = line.slice(separatorIndex + 1).trim();

      if (value.length > 0) {
        sitemaps.push(value);
      }
    }
  }

  return sitemaps;
}

/**
 * Longest-matching-rule wins (the standard robots.txt tie-break); an Allow
 * and a Disallow of equal length both matching favors Allow, matching the
 * conventional interpretation. No path is disallowed when no rule matches
 * at all.
 */
function makeIsAllowed(rules: RobotsRule[]): (path: string) => boolean {
  return (path: string): boolean => {
    let best: RobotsRule | null = null;

    for (const rule of rules) {
      if (rule.path.length === 0) {
        // An empty Disallow value means "disallow nothing" per the spec.
        continue;
      }

      if (!path.startsWith(rule.path)) {
        continue;
      }

      if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.kind === "allow")) {
        best = rule;
      }
    }

    return best ? best.kind === "allow" : true;
  };
}

export function parseRobotsTxt(body: string): { isAllowed: (path: string) => boolean; sitemaps: string[] } {
  const lines = body.split(/\r?\n/);
  const rules = selectApplicableGroup(lines);
  const sitemaps = extractSitemaps(lines);

  return { isAllowed: makeIsAllowed(rules), sitemaps };
}

/**
 * Fetches and parses `${origin}/robots.txt`. Never throws — see RobotsResult
 * for the three possible outcomes and this module's own doc for why
 * "unreachable" is treated conservatively by the caller (discover.ts), not
 * here.
 */
export async function fetchRobots(
  origin: string,
  hostname: string,
  budget: FetchBudget,
  limits: DiscoveryLimits
): Promise<RobotsResult> {
  const result = await safeFetchText({
    url: `${origin}/robots.txt`,
    scopeHostname: hostname,
    acceptedContentTypes: ["text/plain", "text/xml", "application/xml"],
    budget,
    timeoutMs: limits.requestTimeoutMs,
    maxRedirects: limits.maxRedirects,
    // robots.txt is conventionally small; capped independently of the
    // general maxResponseBytes so a misconfigured retailer serving a huge
    // "robots.txt" can never eat the same budget a real sitemap needs.
    maxResponseBytes: Math.min(limits.maxResponseBytes, 512 * 1024),
    operation: "discovery",
  });

  if (!result.ok) {
    if (result.reason === "http_error" && result.httpStatus === 404) {
      return { status: "allowed_all", sitemaps: [] };
    }

    return { status: "unreachable" };
  }

  const parsed = parseRobotsTxt(result.text);

  return { status: "parsed", isAllowed: parsed.isAllowed, sitemaps: parsed.sitemaps };
}

/**
 * Pure User-Agent-based classification for /go click analytics. No
 * external API, no client-side fingerprinting script — a fixed set of
 * substring/regex checks against the request's own `User-Agent` header,
 * same "cheap and deterministic" constraint this feature requires
 * throughout.
 */

export const DEVICE_TYPES = ["mobile", "tablet", "desktop", "other"] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

const TABLET_PATTERN = /ipad|tablet|kindle|playbook|silk/i;
const MOBILE_PATTERN = /iphone|ipod|android|mobi|windows phone|blackberry|opera mini|iemobile/i;
const DESKTOP_PATTERN = /macintosh|windows nt|linux|x11|cros/i;

/**
 * J: mobile | tablet | desktop | other, from a raw `User-Agent` string.
 * Order matters — checked most-specific first: an iPad's UA also matches
 * "mobile"-ish substrings in some historical Safari versions, so tablet is
 * checked before mobile; a plain Android phone UA contains "Android" but
 * not (necessarily) "Mobile" in some webview contexts, but real phone UAs
 * overwhelmingly do include it — treated as mobile. Anything unrecognized
 * (missing header, an unusual bot/library UA that isn't desktop-shaped
 * either) falls to "other" rather than guessing.
 */
export function classifyDeviceType(userAgent: string | null): DeviceType {
  if (!userAgent || userAgent.trim().length === 0) {
    return "other";
  }

  if (TABLET_PATTERN.test(userAgent)) {
    return "tablet";
  }

  if (MOBILE_PATTERN.test(userAgent)) {
    return "mobile";
  }

  if (DESKTOP_PATTERN.test(userAgent)) {
    return "desktop";
  }

  return "other";
}

/**
 * Section 15's "ignore obvious internal health-check/user-agent patterns"
 * — a short, deliberately conservative list: known bot/crawler UA
 * substrings, common HTTP client libraries (curl/wget/python-requests),
 * and social-network LINK-PREVIEW unfurl bots (facebookexternalhit,
 * Slackbot, Twitterbot, Discordbot, TelegramBot, WhatsApp) — the last
 * group specifically because composing/sharing a Cheapskit /go link on a
 * social platform routinely triggers an automatic preview fetch of that
 * exact URL, which is not a real visitor click and must never be counted
 * as one. This is intentionally NOT a general anti-bot system (no
 * CAPTCHA, no scoring, no IP reputation) — see this module's own doc and
 * the task's explicit "do not build complex anti-bot infrastructure".
 * Missing/empty User-Agent is NOT treated as a bot signal on its own —
 * some legitimate privacy-conscious clients omit it; guessing "no UA =
 * bot" would risk under-counting real traffic more than it filters noise.
 */
const BOT_UA_PATTERNS = [
  /bot\b/i,
  /crawler/i,
  /spider/i,
  /curl\//i,
  /wget\//i,
  /python-requests/i,
  /go-http-client/i,
  /headlesschrome/i,
  /facebookexternalhit/i,
  /slackbot/i,
  /twitterbot/i,
  /discordbot/i,
  /telegrambot/i,
  /whatsapp/i,
  /linkedinbot/i,
  /pingdom/i,
  /uptimerobot/i,
];

export function isLikelyBotUserAgent(userAgent: string | null): boolean {
  if (!userAgent) {
    return false;
  }

  return BOT_UA_PATTERNS.some((pattern) => pattern.test(userAgent));
}

/**
 * K: a browser's own speculative prefetch/prerender of a link (the
 * standardized `Sec-Purpose`/legacy `Purpose`/`X-Purpose` request headers)
 * — never a real navigation the visitor actually initiated. Checked
 * independently from isLikelyBotUserAgent above (a prefetch carries a
 * completely normal browser User-Agent).
 */
export function isPrefetchRequest(headers: { get(name: string): string | null }): boolean {
  const secPurpose = headers.get("sec-purpose") ?? "";
  const purpose = headers.get("purpose") ?? headers.get("x-purpose") ?? headers.get("x-moz") ?? "";

  return /prefetch|prerender/i.test(secPurpose) || /prefetch|preview/i.test(purpose);
}

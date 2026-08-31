/**
 * HTML fallback link discovery (task item 6). Regex-based `<a href>`
 * extraction only — no DOM parser, no JavaScript execution, no browser
 * automation (Playwright/Puppeteer are explicitly out of scope). This is
 * only ever used to find MORE candidate URLs when sitemaps yielded too
 * few — never to read product data out of the page.
 */

const HREF_PATTERN = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

/**
 * Extracts raw `href` values from an HTML document, capped at `maxLinks`.
 * Never throws — HTML that doesn't match the pattern simply yields no
 * links. Values are returned exactly as written in the markup (relative or
 * absolute, HTML-entity-encoded or not) — resolution/normalization/
 * validation is discover.ts's shared pipeline, the same one sitemap leaf
 * hrefs go through.
 */
export function extractHrefs(html: string, maxLinks: number): string[] {
  const hrefs: string[] = [];
  let match: RegExpExecArray | null;

  HREF_PATTERN.lastIndex = 0;

  while ((match = HREF_PATTERN.exec(html)) !== null && hrefs.length < maxLinks) {
    const raw = match[1] ?? match[2] ?? match[3] ?? "";
    const decoded = raw.replace(/&amp;/g, "&").trim();

    if (decoded.length > 0) {
      hrefs.push(decoded);
    }
  }

  return hrefs;
}

# Cheapskit Shopee Capture (dev/private extension)

A minimal Manifest V3 Chrome/Chromium extension with ONE user-initiated
capture flow for Cheapskit's manual Shopee affiliate-link intake flow
(`/admin/sources/shopee`):

**Product capture** — reads conservative product facts (title, price,
reference price, availability, image) AND, automatically, Shopee's own
"Price Breakdown" popup (Original Price / Product Discount / Shop Voucher
Discount / Voucher Discount / Estimated Price) from a Shopee product page
the **admin explicitly opens**. Used when Cheapskit's server-side fetch
returns `NEEDS_PRODUCT_DATA` (Shopee's product pages are a client-rendered
SPA; a plain server-side HTTP GET often can't see price data the admin's
own browser renders normally).

This is **not** a crawler, **not** a scraper, and **not** published to the
Chrome Web Store. It only ever reads the one page the admin explicitly
opened, for the one product the admin is trying to analyze, once.

## What it does NOT do

- No automated crawling across products.
- No CAPTCHA bypass, browser-stealth, or anti-bot circumvention.
- No proxy rotation.
- No reading of Shopee cookies, auth tokens, or account/localStorage data.
- No hidden Shopee API calls — only what the rendered DOM already shows.
- No `<all_urls>` permission — only the exact hosts it needs.
- No remote code — every script ships in this folder, nothing is fetched at
  runtime.
- No Cheapskit admin credential is ever stored in the extension. The
  extension never talks to Cheapskit's database directly; it only ever hands
  facts to the admin's own already-authenticated browser tab.
- No click. The automatic Price Breakdown reveal (see below) only ever
  dispatches read-only hover events (`pointerover`/`mouseover`/
  `mouseenter`) on the exact price-breakdown trigger it identifies — never
  a click, never Add to Cart, never a variant/voucher selection, never
  checkout, never navigation elsewhere.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | `chrome.storage.session` — an in-memory-only, per-browser-session store for the temporary capture context (shopId/itemId/tab ids). Never written to disk, never a credential. |
| `tabs` | Open the Shopee tab (`chrome.tabs.create`) and message a specific tab by id (`chrome.tabs.sendMessage`). |
| `host_permissions`: `https://shopee.com.my/*`, `https://*.shopee.com.my/*` | Where the content script that reads the rendered product page runs. |
| `host_permissions`: `https://cheapskit.com/admin/sources/shopee*`, `http://localhost:3000/admin/sources/shopee*` | Where the content script that bridges the Admin page and the extension runs. Scoped to this one route, not the whole site. |

## Architecture

```
Cheapskit Admin tab (React)
  │  window.postMessage({source:"cheapskit-admin", type:"CHEAPSKIT_SHOPEE_CAPTURE_START", ...})
  ▼
content/admin-bridge.js  (content script on /admin/sources/shopee*)
  │  ack'd back to the page immediately (proves the extension is present)
  │  chrome.runtime.sendMessage({type:"CAPTURE_START", ...})
  ▼
background.js  (service worker, ES module)
  │  saves {shopId, itemId, adminTabId} to chrome.storage.session (AWAITED, before the tab exists)
  │  chrome.tabs.create({url: <the exact affiliate URL>})
  │  attaches the resolved shopeeTabId to the SAME session in a second write
  ▼
content/shopee-capture.js  (content script on shopee.com.my — a CLASSIC script;
  │  dynamically `import()`s src/bootstrap.js + src/capture-session.js)
  │  chrome.runtime.sendMessage({type:"CAPTURE_QUERY"}) → confirms an active session for THIS tab (retried briefly)
  │  polls src/capture-session.js's runCaptureTick() up to ~10s, measured from the
  │    session's ORIGINAL createdAt so a mid-redirect re-injection never resets the clock
  │  chrome.runtime.sendMessage({type:"CAPTURE_RESULT", captureId, status, facts?})
  ▼
background.js
  │  chrome.tabs.sendMessage(adminTabId, {type:"CAPTURE_RESULT", ...})
  ▼
content/admin-bridge.js
  │  window.postMessage({source:"cheapskit-extension", type:"CHEAPSKIT_SHOPEE_CAPTURE_RESULT", ...})
  ▼
Cheapskit Admin tab (React) — ShopeeIntakeForm receives the result
```

No affiliate URL, price, or fact ever travels through a URL query string, an
API key, or a persistent credential. The affiliate URL exists in memory only
for the moment it takes `background.js` to call `chrome.tabs.create()` — it
is never logged and never written to `chrome.storage`.

### Automatic Price Breakdown reveal (within the same capture)

Once the normal product facts are ready, `src/capture-session.js` also
tries to obtain Shopee's own "Price Breakdown" popup — WITHOUT the admin
having to manually hover anything — in strict priority order, all within
the same overall ~10s capture budget:

```
extraction ready (title/price/availability/image)
  │
  ▼
1. READ WITHOUT INTERACTION (src/price-breakdown-extract.js)
   - an already-visible popup, OR
   - a HIDDEN popup that is provably product-scoped (role="tooltip"/
     "dialog", or the resolved target of an aria-describedby/aria-controls
     reference) — never an arbitrary hidden blob
   │
   ├─ found → done, no hover needed at all
   │
   ▼ not found
2. LOCATE THE TRIGGER (src/price-breakdown-reveal.js)
   - anchor on the exact DOM leaf holding the already-validated currentPrice
   - climb a small bounded number of ancestor levels (the price row/card)
   - within THAT container only, pick the first interactive-looking element
     (svg/button/[role="button"]/[tabindex]/img) that isn't the anchor,
     isn't a purchase action, and isn't inside an excluded subtree
     (voucher lists, shipping, recommendations)
   │
   ├─ no trigger found → finalize `ok` immediately, priceBreakdown simply
   │  absent (task: never CAPTURE_TIMEOUT just because of this)
   │
   ▼ trigger found
3. DISPATCH ONE BOUNDED HOVER (dispatchHoverReveal)
   - pointerover → mouseover → mouseenter, real DOM events, NEVER a click
   - at most ONCE per content-script instance (breakdownRevealAttempted)
   │
   ▼
4. BOUNDED POLL for the popup to materialize — up to ~2s, still inside the
   overall 10s budget
   │
   ├─ popup appears → read it, done
   └─ never appears → finalize `ok` anyway, priceBreakdown simply absent
```

`marketplaceBasePrice = originalPrice - productDiscount` is what flows into
the deterministic deal filter/DealJudge as `currentPrice` server-side
(`src/shopee/validate-price-breakdown.ts`) — never the voucher-conditional
`estimatedPrice`. See that module's own doc for the exact Razer worked
example (RM649 → RM92.91, not RM88.91).

## Pure logic vs. browser glue

The actual extraction/decision rules live in plain, unit-tested ES modules
under `src/`:

- `src/identity.js` — parses `{shopId, itemId}` out of a Shopee URL (the same
  three patterns `src/shopee/resolve-link.ts` supports server-side, ported
  here since this extension is a separate, unbundled runtime).
- `src/extract.js` — conservative DOM/JSON-LD product-fact extraction (title,
  current price, reference price, availability, image).
- `src/price-breakdown-extract.js` — reads the Price Breakdown popup's five
  labels (Original Price / Product Discount / Shop Voucher Discount /
  Voucher Discount / Estimated Price), scoped to one coherent container so
  a same-named label sitting elsewhere on the page can never leak in.
  Reads a HIDDEN popup too, but only when its relationship to the product's
  own price control is provable via ARIA/role semantics. Returns RAW
  numbers only — every arithmetic relationship is re-derived server-side
  (`src/shopee/validate-price-breakdown.ts`).
- `src/price-breakdown-reveal.js` — finds the exact price-breakdown trigger
  (anchored on the already-validated current price, bounded to its own
  row/card) and dispatches a bounded, read-only hover sequence on it —
  never a click, never anything outside that one element.
- `src/capture-session.js` — ties all of the above into one per-tick
  decision (`pending` / `ok` / `CAPTURE_IDENTITY_MISMATCH` /
  `CAPTURE_INCOMPLETE` / `CAPTURE_UNSUPPORTED_PAGE` / `CAPTURE_TIMEOUT`),
  owns the automatic Price Breakdown reveal state machine described above,
  and refuses to do anything at all without an active, user-initiated
  session.
- `src/bootstrap.js` — the content script's own orchestration (retry the
  "is there an active session" query; poll on an interval until a terminal
  decision), factored out so it's testable with fake timers instead of a
  real tab.
- `src/session-store.js` — background.js's session bookkeeping (create /
  attach tab id / prune / look up / remove), as plain synchronous map
  transforms so it's testable without a real `chrome.storage.session`.

`background.js` (a real ES module — see "Module loading" below) `export`s
its message handlers directly for unit testing (`background.test.js`);
`content/*.js` stay classic scripts and are the genuinely
untestable-without-a-real-browser glue — see "Manual test procedure" below
for how to exercise them, and "Debugging" for where their console output
goes.

## Module loading — why this matters, and what NOT to redo

Manifest V3's `content_scripts` manifest key has **no** `"type": "module"`
option — content scripts declared there always execute as classic,
non-module scripts, full stop. (The background **service worker** is
different: `"background": {"service_worker": "background.js", "type":
"module"}` IS real and is what `background.js` uses.)

An earlier version of `content/shopee-capture.js` used a top-level `import`
statement while incorrectly setting `"type": "module"` on its
`content_scripts` entry. Chrome silently ignored the unrecognised key,
injected the file as an ordinary classic script, and its `import` threw
`Uncaught SyntaxError: Cannot use import statement outside a module` the
instant the script tried to run — meaning it **never executed at all**.
Symptom in production: the admin-bridge ack always worked (that script has
no imports), but nothing on the Shopee tab side ever queried a session,
polled the page, or reported a result, so the capture always ended in
`CAPTURE_TIMEOUT`.

The fix, still with **zero bundler and zero build step**:

- `content/shopee-capture.js` stays a classic script, and loads its real ES
  module dependencies with a **dynamic** `import(chrome.runtime.getURL(...))`
  call — dynamic `import()` works from any script regardless of whether
  that script itself is a module, per the JS spec, and this is Chrome's own
  documented mechanism for a content script to use extension-packaged ES
  modules.
- The dynamically-imported files (`src/bootstrap.js`, `src/capture-session.js`,
  and its own further imports `src/extract.js`/`src/identity.js`/
  `src/price-breakdown-extract.js`/`src/price-breakdown-reveal.js`) are
  declared in `manifest.json`'s `web_accessible_resources`, scoped to
  Shopee page matches only — required for a content script's dynamic
  import of an extension-local module to resolve at all, and scoped
  narrowly rather than exposed to every page.
- Every relative import INSIDE those `src/*.js` files uses an explicit
  `.js` extension (`from "./extract.js"`, never `from "./extract"`) —
  browser ES module resolution, unlike Node/Vite's test resolution, does
  not append an extension for you; an earlier version of
  `capture-session.js` omitted these and would have failed to resolve its
  own dependencies the moment it was actually loaded by a browser.

**Do not** reintroduce `"type": "module"` on a `content_scripts` entry —
it is not a real manifest key and Chrome will not error on it, it will just
silently fail to do what you want.

## Loading the extension locally in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the `tools/shopee-capture-extension/` folder.
5. Confirm it appears as "Cheapskit Shopee Capture (Dev)", enabled.

To pick up a code change, click the refresh icon on the extension's card in
`chrome://extensions`, then reload any open Cheapskit admin/Shopee tabs.

## Debugging — where to actually see errors

A silent failure like the module-loading bug above never shows up in the
Cheapskit admin page's own console — always check ALL THREE of these:

1. **`chrome://extensions` → this extension's card → "Errors"** (a red
   button appears on the card when there are any). This is where a
   manifest problem or an uncaught exception in `background.js` or a
   content script's *injection* itself gets reported — e.g. `Cannot use
   import statement outside a module`, or a `web_accessible_resources`
   mismatch.
2. **"Inspect views: service worker"** on the same card — opens DevTools
   attached to `background.js`. Every `[cheapskit-shopee-capture]` log from
   `background.js` (`capture_request_received`, `session_saved`,
   `shopee_tab_created`, `shopee_tab_updated`, `capture_result_received`)
   appears here. If the service worker shows as "inactive", click it once
   to wake it and retry.
3. **The Shopee tab's own DevTools Console** (F12 on that tab, not the
   admin tab) — every `[cheapskit-shopee-capture]` log from
   `content/shopee-capture.js` appears here:
   - lifecycle: `content_script_loaded`, `session_lookup_start`,
     `session_found`/`session_missing`, `identity_check`, `poll_start`,
     `poll_tick attempt=N`, `capture_success`/`capture_incomplete`/
     `capture_timeout`/`capture_identity_mismatch`/
     `capture_unsupported_page`, `availability_result=...`
   - automatic Price Breakdown reveal: `price_breakdown_search`,
     `price_breakdown_found_existing` (read without interaction),
     `price_breakdown_trigger_found`, `price_breakdown_hover_dispatched`
     (hover was needed), `price_breakdown_popup_found` (the hover worked),
     `price_breakdown_unavailable` (no trigger, or the popup never
     appeared — capture still succeeds either way)

   **If `content_script_loaded` never appears at all**, the content script
   failed to even start — check this same console for a syntax/resolution
   error first (this is exactly how the module-loading bug above showed
   itself).

Common error strings and what they mean here:

| Error | Likely cause |
| --- | --- |
| `Cannot use import statement outside a module` | A content script has a top-level `import` but is not (and cannot be) declared as a module — see "Module loading" above. |
| `Failed to resolve module specifier "./x"` | A relative import inside a dynamically-imported `src/*.js` file is missing its `.js` extension. |
| `Could not establish connection. Receiving end does not exist.` | `chrome.runtime.sendMessage`/`chrome.tabs.sendMessage` was sent to a tab/context with no listener yet (e.g. the admin tab was closed, or the content script hasn't finished loading) — background.js already catches this around `chrome.tabs.sendMessage` to the admin tab. |
| `Extension context invalidated.` | The extension was reloaded/updated while a tab's content script was still running against the OLD instance — reload the affected tab. |
| A resource blocked with a `web_accessible_resources` mention | The dynamically-imported file isn't listed in `manifest.json`'s `web_accessible_resources`, or the current page doesn't match its `matches` list. |

## Manual test procedure

1. Start the Cheapskit dev server (`npm run dev`, or the Shopee flow's
   deployed environment) and load the extension as above (or reload it, if
   you already had a previous version loaded — see "Exact reload steps"
   below).
2. Go to `/admin/sources/shopee`, paste a Shopee affiliate link known to
   return `NEEDS_PRODUCT_DATA` from server-side analysis.
3. Click **Capture from Shopee**. A new tab should open on the affiliate
   link, redirecting through to the real Shopee product page. Open that
   tab's DevTools Console and confirm you see, in order,
   `content_script_loaded` → `session_lookup_start` → `session_found` →
   `identity_check` → `poll_start` → `poll_tick attempt=1` (repeating) →
   `price_breakdown_search` → EITHER `price_breakdown_found_existing` OR
   (`price_breakdown_trigger_found` → `price_breakdown_hover_dispatched` →
   `price_breakdown_popup_found`) OR `price_breakdown_unavailable` →
   `capture_success`. If the affiliate link's own redirect chain lands on
   more than one `shopee.com.my` page before the final product page, you
   may see `content_script_loaded` appear MORE THAN ONCE (a fresh content
   script instance per navigation) — this is expected; the session survives
   across them (see "Module loading" above for why).
4. Within a few seconds, the Admin tab should show a review panel: title,
   current price, reference price, savings, discount %, availability,
   image — and, when the Price Breakdown popup was obtained (automatically,
   with no manual hover from you), a note that it's using that preferred
   evidence. Cross-check the service worker console (see "Debugging"
   above) shows `capture_result_received status=ok`.
5. Click **Analyse Captured Deal** — this calls
   `analyzeCapturedShopeeLinkAction`, which re-resolves the affiliate URL
   server-side, confirms the identity match, re-validates the captured
   Price Breakdown numbers from scratch
   (`src/shopee/validate-price-breakdown.ts`), and runs the normal
   deterministic filter → market-aware DealJudge → deal-write pipeline.
6. To test the "extension not installed" path: disable the extension in
   `chrome://extensions` and repeat step 2/3 — the Admin page should show
   "Cheapskit Shopee Capture extension is not installed or enabled" within
   a couple of seconds, never a generic error.
7. To test identity-mismatch handling: after clicking Capture, manually
   navigate the opened Shopee tab to a DIFFERENT product before it finishes
   capturing — the Admin tab should report `CAPTURE_IDENTITY_MISMATCH`.

## Manual test: the Razer RM649 → RM92.91 Price Breakdown example

This is the exact real-world case that motivated automatic Price Breakdown
capture: a Shopee product page shows a small price/voucher breakdown
trigger beside the displayed price, which — when hovered — reveals:

```
Price Breakdown
Original Price          RM649.00
Product Discount       -RM556.09
Shop Voucher Discount    -RM4.00
Estimated Price          RM88.91
```

1. Paste the affiliate link and click **Capture from Shopee**. Do
   **NOT** hover anything yourself on the Shopee tab — the extension
   should do it automatically.
2. In the Shopee tab's console, confirm you see `price_breakdown_search` →
   `price_breakdown_trigger_found` → `price_breakdown_hover_dispatched` →
   `price_breakdown_popup_found` (or, if Shopee happened to already render
   the popup content on the page, `price_breakdown_found_existing`
   instead — either is a correct outcome).
3. The Admin tab's review panel should show the popup-derived numbers:
   Current Price **RM92.91**, Reference Price **RM649.00** — never
   RM88.91 (that number is voucher-conditional, shown separately).
4. Click **Analyse Captured Deal**. On a STRONG_DEAL verdict, the deal
   appears in Admin → Deals Worth Publishing with the exact original
   affiliate URL as its CTA, and the result view's "Shopee Price" section
   shows the voucher price as separate, conditional context.
5. To confirm a product with NO reference price and NO Price Breakdown at
   all is still handled honestly: repeat with a product page that has
   neither — capture should still succeed (title/price/availability/image
   only), and analysis should report `NOT_A_DEAL` / `NO_REFERENCE_PRICE`.

## Exact extension reload + production retest steps

After pulling a code change to this extension:

1. Go to `chrome://extensions`.
2. Find "Cheapskit Shopee Capture (Dev)" and click its refresh/reload icon
   (a circular arrow on the card) — this is required even for a `src/*.js`
   change, since Chrome caches the loaded extension bundle.
3. Close and reopen (or hard-refresh) any Shopee product tab AND the
   Cheapskit `/admin/sources/shopee` tab that were open before the reload —
   an already-injected content script from the OLD extension instance will
   throw `Extension context invalidated.` on its next `chrome.runtime.*`
   call otherwise.
4. Re-run the manual test procedure above from step 2.

# Cheapskit Shopee Capture (dev/private extension)

A minimal Manifest V3 Chrome/Chromium extension with TWO user-initiated
capture flows for Cheapskit's manual Shopee affiliate-link intake flow
(`/admin/sources/shopee`):

1. **Product capture** — reads conservative product facts (title, price,
   reference price, availability, image) from a Shopee product page the
   **admin explicitly opens**, for when Cheapskit's server-side fetch
   returns `NEEDS_PRODUCT_DATA` (Shopee's product pages are a
   client-rendered SPA; a plain server-side HTTP GET often can't see price
   data the admin's own browser renders normally).
2. **Cart-discount capture** — reads Shopee's own cart "Discount Detail"
   breakdown when the product page has NO struck-through reference price at
   all, but Shopee's cart still proves a genuine PRODUCT-level markdown
   exists (as opposed to a conditional voucher). Used only when product
   capture already reported `NOT_A_DEAL` / `NO_REFERENCE_PRICE`. See
   `src/shopee/validate-cart-facts.ts` for the exact pricing semantics
   (referencePrice / productDiscount / baseProductPrice / voucherDiscount /
   checkoutPrice).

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
- Cart capture NEVER adds items to cart, changes quantities, selects
  variants, applies vouchers, removes items, or proceeds to checkout. The
  admin does all of that manually; the extension only reads the visible
  "Discount Detail" panel and cart-item selection state the admin already
  produced.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | `chrome.storage.session` — an in-memory-only, per-browser-session store for the temporary capture context (shopId/itemId/tab ids). Never written to disk, never a credential. Product and cart captures use SEPARATE storage keys so they never collide. |
| `tabs` | Open the Shopee tab (`chrome.tabs.create`) and message a specific tab by id (`chrome.tabs.sendMessage`). |
| `host_permissions`: `https://shopee.com.my/*`, `https://*.shopee.com.my/*` | Where the content scripts that read the rendered product/cart pages run. |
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

### Cart-discount capture (second flow)

```
Cheapskit Admin tab — "Check Cart Discount" clicked
  │  window.postMessage({..., type:"CHEAPSKIT_SHOPEE_CART_CAPTURE_START", shopId, itemId})
  ▼
content/admin-bridge.js  →  chrome.runtime.sendMessage({type:"CART_CAPTURE_START", ...})
  ▼
background.js
  │  saves session to a SEPARATE storage key (never affiliateUrl — there isn't one here)
  │  chrome.tabs.create({url: "https://shopee.com.my/cart"})  <- Shopee's OWN generic cart page, nothing else
  ▼
Admin manually: selects the item in cart, opens "Discount Detail"
  ▼
content/shopee-cart-capture.js  (classic script, matches .../cart* only)
  │  dynamically imports src/bootstrap.js + src/cart-capture-session.js
  │  polls src/cart-extract.js's extractShopeeCartFacts() for up to ~90s
  │  chrome.runtime.sendMessage({type:"CART_CAPTURE_RESULT", captureId, status, facts?})
  ▼
background.js  →  chrome.tabs.sendMessage(adminTabId, {type:"CART_CAPTURE_RESULT", ...})
  ▼
content/admin-bridge.js  →  window.postMessage({..., type:"CHEAPSKIT_SHOPEE_CART_CAPTURE_RESULT", ...})
  ▼
Cheapskit Admin tab — review panel, then "Analyse Cart Discount"
  → analyzeCartCapturedShopeeLinkAction → src/shopee/analyze-cart-captured.ts
  → re-resolves the affiliate URL, re-validates every cart number
    (src/shopee/validate-cart-facts.ts), then the SAME deterministic
    filter → DealJudge → deal-write pipeline every other Shopee path uses.
```

## Pure logic vs. browser glue

The actual extraction/decision rules live in plain, unit-tested ES modules
under `src/`:

- `src/identity.js` — parses `{shopId, itemId}` out of a Shopee URL (the same
  three patterns `src/shopee/resolve-link.ts` supports server-side, ported
  here since this extension is a separate, unbundled runtime).
- `src/extract.js` — conservative DOM/JSON-LD product-fact extraction (title,
  current price, reference price, availability, image).
- `src/capture-session.js` — ties the two together into one per-tick
  decision (`pending` / `ok` / `CAPTURE_IDENTITY_MISMATCH` /
  `CAPTURE_INCOMPLETE` / `CAPTURE_UNSUPPORTED_PAGE` / `CAPTURE_TIMEOUT`), and
  refuses to do anything at all without an active, user-initiated session.
- `src/bootstrap.js` — the content scripts' own orchestration (retry the
  "is there an active session" query; poll on an interval until a terminal
  decision), factored out so it's testable with fake timers instead of a
  real tab. Shared by BOTH product and cart capture.
- `src/session-store.js` — background.js's session bookkeeping (create /
  attach tab id / prune / look up / remove), as plain synchronous map
  transforms so it's testable without a real `chrome.storage.session`.
  Shared by both capture flows (each uses its own storage key).
- `src/cart-extract.js` — conservative extraction of Shopee's cart
  "Discount Detail" breakdown (Subtotal / Product Discount / Voucher
  Discount / Saved / Total Amount) plus cart-selection attribution signals
  (`payableSelectedCount`, quantity, best-effort item identity). Returns
  RAW numbers only — no arithmetic, no ambiguous/inconsistent judgment;
  see `src/shopee/validate-cart-facts.ts` for the authoritative,
  server-side re-derivation.
- `src/cart-capture-session.js` — the cart-page counterpart to
  `capture-session.js`, with a much longer (~90s) poll budget since
  capturing Discount Detail requires real manual admin interaction.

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
  and its own further imports `src/extract.js`/`src/identity.js`) are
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
   `shopee_tab_created`, `shopee_tab_updated`, `capture_result_received`,
   and the cart-capture equivalents `cart_capture_request_received`,
   `cart_session_saved`, `cart_tab_created`, `cart_tab_updated`,
   `cart_capture_result_received`) appears here. If the service worker
   shows as "inactive", click it once to wake it and retry.
3. **The Shopee tab's own DevTools Console** (F12 on that tab, not the
   admin tab) — every `[cheapskit-shopee-capture]` log from
   `content/shopee-capture.js` (`content_script_loaded`,
   `session_lookup_start`, `session_found`/`session_missing`,
   `identity_check`, `poll_start`, `poll_tick attempt=N`,
   `capture_success`/`capture_incomplete`/`capture_timeout`/
   `capture_identity_mismatch`/`capture_unsupported_page`,
   `availability_result=...`) — or, on the cart page,
   `content/shopee-cart-capture.js`'s `cart_content_script_loaded`,
   `cart_session_lookup_start`, `cart_session_found`/`cart_session_missing`,
   `cart_poll_tick attempt=N`, `cart_capture_success`/`cart_capture_timeout`/
   `cart_capture_identity_mismatch` — appears here.
   **If `content_script_loaded`/`cart_content_script_loaded` never appears
   at all**, the content script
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
   deployed environment) and load the extension as above.
2. Go to `/admin/sources/shopee`, paste a Shopee affiliate link known to
   return `NEEDS_PRODUCT_DATA` from server-side analysis.
3. Click **Capture from Shopee**. A new tab should open on the affiliate
   link, redirecting through to the real Shopee product page. Open that
   tab's DevTools Console and confirm you see, in order,
   `content_script_loaded` → `session_lookup_start` → `session_found` →
   `identity_check` → `poll_start` → `poll_tick attempt=1` (repeating) →
   `capture_success`. If the affiliate link's own redirect chain lands on
   more than one `shopee.com.my` page before the final product page, you
   may see `content_script_loaded` appear MORE THAN ONCE (a fresh content
   script instance per navigation) — this is expected; the session survives
   across them (see "Module loading" above for why).
4. Within a few seconds, the Shopee tab's content script should extract
   facts and the Admin tab should show a review panel (title, current price,
   reference price, savings, discount %, availability, image). Cross-check
   the service worker console (see "Debugging" above) shows
   `capture_result_received status=ok`.
5. Click **Analyse Captured Deal** — this calls
   `analyzeCapturedShopeeLinkAction`, which re-resolves the affiliate URL
   server-side, confirms the identity match, and runs the normal
   deterministic filter → DealJudge → deal-write pipeline.
6. To test the "extension not installed" path: disable the extension in
   `chrome://extensions` and repeat step 2/3 — the Admin page should show
   "Cheapskit Shopee Capture extension is not installed or enabled" within
   a couple of seconds, never a generic error.
7. To test identity-mismatch handling: after clicking Capture, manually
   navigate the opened Shopee tab to a DIFFERENT product before it finishes
   capturing — the Admin tab should report `CAPTURE_IDENTITY_MISMATCH`.

## Manual test: the Razer RM300 → RM119.99 → RM109.99 cart-discount example

This is the exact real-world case that motivated cart-discount capture: a
Shopee product page shows only `RM109.99` labeled "After Voucher", with no
struck-through reference price anywhere.

1. Paste the affiliate link and click **Analyse Deal**. Server-side
   extraction should report `NOT_A_DEAL` with reason `NO_REFERENCE_PRICE`
   (current price RM109.99, reference price `—`).
2. The Admin page now shows **Check Cart Discount** under that result.
   Click it.
3. A new tab opens on Shopee's own `https://shopee.com.my/cart` — never the
   affiliate link. In the service worker console, confirm
   `cart_capture_request_received` → `cart_session_saved` →
   `cart_tab_created`.
4. **Manually**, in that cart tab: add the Razer product to cart yourself
   (or select it if already there) with quantity 1, ensure no OTHER payable
   product is also selected, and open the cart's **Discount Detail** view.
   It should show:
   ```
   Subtotal            RM300.00
   Voucher Discount    -RM10.00
   Product Discount    -RM180.01
   Saved               -RM190.01
   Total Amount        RM109.99
   ```
5. Within a few seconds, the cart tab's console should log
   `cart_content_script_loaded` → `cart_session_found` →
   `cart_poll_tick attempt=N` (repeating) → `cart_capture_success`, and the
   Admin tab should show a **Cart Discount Detail** review panel:
   - Subtotal (reference): RM300.00
   - Product Discount: RM180.01
   - Base Product Price: **RM119.99**
   - Voucher Discount: RM10.00
   - With applicable voucher: RM109.99
6. Click **Analyse Cart Discount**. This calls
   `analyzeCartCapturedShopeeLinkAction`, which re-resolves the affiliate
   URL, re-derives/re-validates every number itself
   (`src/shopee/validate-cart-facts.ts`), and runs the normal deterministic
   filter → DealJudge → deal-write pipeline using **currentPrice = 119.99,
   referencePrice = 300** — never 109.99. On a STRONG_DEAL verdict, the
   deal appears in Admin → Deals Worth Publishing with the exact original
   affiliate URL as its CTA, and the review panel shows "RM109.99 with
   applicable voucher" as separate, conditional context.
7. To confirm voucher-only "discounts" are rejected: repeat with a product
   whose cart shows `Product Discount RM0.00` and only a `Voucher Discount`
   — the Admin page should report `NO_PRODUCT_DISCOUNT`, and DealJudge
   should never be called (check the server logs / no new deal appears).

# Cheapskit Shopee Capture (dev/private extension)

A minimal Manifest V3 Chrome/Chromium extension that captures conservative
product facts from a Shopee product page the **admin explicitly opens**, for
Cheapskit's manual Shopee affiliate-link intake flow
(`/admin/sources/shopee`). It exists only for the case where Cheapskit's
server-side fetch returns `NEEDS_PRODUCT_DATA` — Shopee's product pages are a
client-rendered SPA, so a plain server-side HTTP GET often cannot see price
data that the admin's own browser renders normally.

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
background.js  (service worker)
  │  stores {shopId, itemId, adminTabId, shopeeTabId} in chrome.storage.session
  │  chrome.tabs.create({url: <the exact affiliate URL>})
  ▼
content/shopee-capture.js  (content script on shopee.com.my, ES module)
  │  chrome.runtime.sendMessage({type:"CAPTURE_QUERY"}) → confirms an active session for THIS tab
  │  polls src/capture-session.js's runCaptureTick() up to ~10s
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

`background.js` and `content/*.js` are thin, untestable-without-a-real-
browser glue around those modules — see "Manual test procedure" below for
how to exercise them.

## Loading the extension locally in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the `tools/shopee-capture-extension/` folder.
5. Confirm it appears as "Cheapskit Shopee Capture (Dev)", enabled.

To pick up a code change, click the refresh icon on the extension's card in
`chrome://extensions`, then reload any open Cheapskit admin/Shopee tabs.

## Manual test procedure

1. Start the Cheapskit dev server (`npm run dev`, or the Shopee flow's
   deployed environment) and load the extension as above.
2. Go to `/admin/sources/shopee`, paste a Shopee affiliate link known to
   return `NEEDS_PRODUCT_DATA` from server-side analysis.
3. Click **Capture from Shopee**. A new tab should open on the affiliate
   link, redirecting through to the real Shopee product page.
4. Within a few seconds, the Shopee tab's content script should extract
   facts and the Admin tab should show a review panel (title, current price,
   reference price, savings, discount %, availability, image).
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

# Stage 12 — Marketing Automation Engine

Verified deal → deterministic marketing decision → platform copy → claim validation → review queue → (existing) scheduling/publishing.

**Production publishing stays OFF** (`SOCIAL_PUBLISHING_ENABLED` unset). The engine only creates review-ready `social_posts` candidates (`pending_review`). It never approves, schedules or publishes.

## Layers (`src/marketing/`)
| Module | Role |
| --- | --- |
| `economics.ts` | The only numbers a claim may use. A seller's own original price is never a reference; only Stage 11 independent sources are. |
| `eligibility.ts` | Hard gates (deal quality): active/started/unexpired, in stock, linkable, Stage 11 safe + confident + fresh, independent evidence. |
| `score.ts` | Explainable 0–100 marketing score (dealStrength 30, audienceAppeal 15, savingsValue 20, confidence 15, freshness 8, urgency 5, novelty 7) minus penalties (duplicateExposure, recentProductPost, recentMerchantPost, recentCategorySaturation, lowStockConfidence, weakEvidence). Not the deal score. |
| `angles.ts` | Angle offered only if evidence supports it (HISTORICAL_LOW, BELOW_MARKET, BIG_RM_SAVING, BIG_PERCENT_DISCOUNT, PREMIUM_DEAL, PRICE_DROP, POPULAR_PRODUCT, LIMITED_STOCK, VALUE_PICK). |
| `fatigue.ts` | Same deal 7d / same product 3d hard suppress, 10d soft penalty, merchant & category penalties; a major new price drop (≥10% and ≥RM10 below the last posted price) bypasses the cooldown. |
| `schedule.ts` | POST_NOW / SCHEDULE / SKIP: MYT 08:00–22:00 window, 45 min spacing, ≤6/day/platform, never past expiry. |
| `render/x.ts`, `render/threads.ts`, `channels.ts` | Separate renderers + a channel registry (add a platform = renderer + registry entry). |
| `claims.ts` | Deterministic post-generation validation: RM / % math, lowest-price scope, urgency, scarcity, demand, offers, links, length. |
| `ai-copy.ts` | DeepSeek phrases a `{{LINK}}` template from structured verified facts; output is re-validated, else deterministic copy. ≤1 request per deal, ≤2 per run. |
| `plan.ts` | Pure orchestration → `MarketingPlan` (decision, skip reason, score, angle, fatigue, schedule, previews). |
| `planner-service.ts` | Loads facts/history, plans, creates candidates through the existing `createSocialCandidatesForDeal` (new optional `marketingCopy` hook). |
| `engagement/` | Reply foundation: classify → propose → guard → publish (**disabled**). No polling, no webhook. |

## Operating it
* Admin: `/admin/marketing` (Marketing Desk). “Run planner now” creates ≤3 candidates. Approve / reject / cancel / edit / reschedule reuse the existing social actions.
* Scheduled planner is **opt-in**: `MARKETING_PLANNER_SCHEDULED=true`. Foreground ticks only, minutes :22/:52, ≤1 candidate, admitted only if 12 requests fit under the 42 ceiling. Unset = zero requests.
* `MARKETING_AI_DISABLED=true` turns AI phrasing off entirely.

## Schema (`0034_marketing_engine.sql`, NOT applied)
Adds `social_posts.marketing` (jsonb decision record), `marketing_angle`, `marketing_score`, `marketing_variant` + one partial index. Without it the app still works: inserts retry without the columns; reads fall back.

## Stage 13 measurement
`affiliate_clicks.campaign` = `social_posts.campaign_id` (carried in the post link `?src=<platform>&campaign=<id>`); `social_posts` → `deal_id`, `product_id`, `platform`, `marketing_angle`, `marketing_variant`, `marketing.attribution.slot`. Joining clicks → campaign → post gives performance per deal/product/platform/angle/variant/slot.

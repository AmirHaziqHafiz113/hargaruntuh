/**
 * A stable publish idempotency key, per (social post, content_version,
 * platform) — task section 4. Deterministic and pure: no database, no
 * randomness, no clock. The same triple always produces the same key,
 * across every scheduler tick and every retry attempt for that exact row.
 *
 * `postId` alone is already unique per (deal, platform, content_version) —
 * `social_posts_dedupe_idx` (migration 0013) guarantees that — so this key
 * is deliberately a plain, READABLE composition of all three pieces
 * (rather than a hash of the id alone) purely for operator legibility: it
 * shows up in src/social/publisher.ts's SocialPublishInput and would show
 * up in a real provider's own request logs/idempotency records, where
 * "platform:postId:v2" is more useful to a human debugging a stuck post
 * than an opaque re-hash of a uuid already visible elsewhere.
 *
 * Real providers may not support client-supplied idempotency at all, or
 * may support it differently (a header, a request-body field, an
 * idempotency TTL far shorter than Cheapskit's own retry backoff) — this
 * key is offered to a future publisher implementation on a best-effort
 * basis, not a guarantee any given provider will actually honor it. See
 * src/social/publishing/outbox-service.ts's own doc for the specific crash
 * window this cannot close on its own without provider cooperation.
 */

export interface PublishIdempotencyInput {
  postId: string;
  contentVersion: number;
  platform: string;
}

export function buildPublishIdempotencyKey(input: PublishIdempotencyInput): string {
  return `${input.platform}:${input.postId}:v${input.contentVersion}`;
}

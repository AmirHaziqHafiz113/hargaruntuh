/**
 * XPublisher — the SocialPublisher implementation for "x". Ties together
 * the token provider and the HTTP client — this file itself has NO
 * fetch/HTTP-detail knowledge (see client.ts) and NO X-API-URL knowledge
 * (also client.ts). Owns only: "get the token", "call the client", "map
 * the result into PublishResult", "build the external URL".
 *
 * Deliberately has NO isXPublisherConfigured() gate of its own (unlike
 * Task 9's original version): the token provider itself
 * (DurableXAccessTokenProvider by default — see token-provider.ts) is now
 * the single source of truth for "is a token actually available", since
 * it can come from either a durable OAuth connection or the legacy static
 * X_ACCESS_TOKEN env var. A `null` from getAccessToken() IS the
 * "unavailable" signal — checking isXPublisherConfigured() here first
 * would only ever be a redundant, potentially stale second opinion (it is
 * a synchronous, DB-unaware plausibility check — see config.ts's own
 * doc — not the real-time truth).
 *
 * -----------------------------------------------------------------------------
 * Image / media — X posts publish the product image WITH the caption
 * -----------------------------------------------------------------------------
 * When `post.imageUrl` is present, this is no longer optional: the image
 * is fetched (fetchImageForUpload, ../x/media.ts — Cheapskit's own
 * already-stored product image, never generated/cropped/re-hosted),
 * uploaded to X's media endpoint (uploadXMedia, ./client.ts), and the
 * resulting media id is attached to the tweet (createXPost's own
 * `media.media_ids`). ANY failure in that chain — fetch or upload — is a
 * genuine publish FAILURE, routed through the exact same
 * publishFailure()/outbox retry path as any other failure; there is no
 * fallback to a text-only tweet. `post.imageUrl` is null ONLY for a
 * manual, deliberately text-only post today (createManualSocialPostAction
 * never sets image_url) — that path is completely unchanged from before.
 *
 * Reuses the SAME OAuth 2.0 Bearer token this class already obtains for
 * tweet creation — X's media-upload endpoint accepts the identical
 * credential, so no new auth surface/provider is introduced.
 */

import "server-only";

import {
  publishFailure,
  publishSuccess,
  type PublishResult,
  type SocialPublishInput,
  type SocialPublisher,
} from "@/social/publisher";

import { createXPost, uploadXMedia } from "./client";
import { fetchImageForUpload } from "./media";
import { DurableXAccessTokenProvider, type XAccessTokenProvider } from "./token-provider";

/**
 * Task section 2: "Construct external URL safely from returned post ID...
 * Do not depend on knowing the account username." `/i/web/status/{id}` is
 * X's own username-independent permalink form (used by X's web client
 * itself for exactly this case — a working, functional redirect to the
 * canonical `/{username}/status/{id}` URL, not a REST API response field;
 * there is no username in CreatePostsRequest's response body to build the
 * canonical form from without a second lookup call this task does not
 * add).
 */
function buildXPostUrl(id: string): string {
  return `https://x.com/i/web/status/${id}`;
}

export class XPublisher implements SocialPublisher {
  readonly platform = "x" as const;

  constructor(private readonly tokenProvider: XAccessTokenProvider = new DurableXAccessTokenProvider()) {}

  async publish(post: SocialPublishInput): Promise<PublishResult> {
    const accessToken = await this.tokenProvider.getAccessToken();

    if (accessToken === null) {
      return publishFailure({
        retryable: false,
        providerErrorCode: "unavailable",
        safeErrorSummary: "X publisher has no access token available.",
      });
    }

    let mediaId: string | null = null;

    if (post.imageUrl) {
      const fetched = await fetchImageForUpload(post.imageUrl);

      if (!fetched.ok) {
        // Image fetch failed — never falls back to a text-only tweet
        // (task: "The requirement is image + text together"). Routed
        // through the exact same failure/retry path as any other publish
        // failure — a transient fetch problem is retryable, a structural
        // one (bad content type, too large) is not; see
        // fetchImageForUpload's own doc for the exact classification.
        return publishFailure({
          retryable: fetched.retryable,
          providerErrorCode: fetched.providerErrorCode,
          safeErrorSummary: fetched.safeErrorSummary,
        });
      }

      const uploaded = await uploadXMedia(fetched.image.bytes, fetched.image.contentType, accessToken);

      if (!uploaded.ok) {
        // Media upload failed — same "no text-only fallback" rule. No
        // tweet has been created at this point (createXPost is never
        // reached), so a later retry of this same post safely re-attempts
        // fetch+upload+create from scratch; it can never produce a
        // duplicate tweet, because none exists yet.
        return publishFailure({
          retryable: uploaded.retryable,
          providerErrorCode: uploaded.providerErrorCode,
          safeErrorSummary: uploaded.safeErrorSummary,
        });
      }

      mediaId = uploaded.id;
    }

    const result = await createXPost(post.caption, accessToken, mediaId);

    if (result.ok) {
      return publishSuccess({ externalPostId: result.id, externalPostUrl: buildXPostUrl(result.id) });
    }

    // Media upload (if any) already succeeded by this point, but tweet
    // creation itself failed — no tweet exists on X, so this is a genuine,
    // safely-retryable failure (or non-retryable, per result.retryable):
    // the uploaded media is simply abandoned (X expires unattached media
    // uploads on its own side), the SAME "abandon rather than guess at
    // reuse" precedent Threads' own container/publish flow already
    // establishes (see ../threads/client.ts's own module doc) — never a
    // second social lifecycle, never an attempt to reuse a stale media id
    // on retry (a fresh retry re-fetches and re-uploads, exactly like a
    // first attempt).
    return publishFailure({
      retryable: result.retryable,
      providerErrorCode: result.providerErrorCode,
      safeErrorSummary: result.safeErrorSummary,
    });
  }
}

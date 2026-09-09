/**
 * ThreadsPublisher — the SocialPublisher implementation for "threads".
 * Same shape/split as src/social/providers/x/publisher.ts: no fetch/HTTP
 * detail here (client.ts), no endpoint/host knowledge here (also
 * client.ts). Owns only: "is this configured", "get the token", "call the
 * two-step client flow", "map the result into PublishResult".
 *
 * -----------------------------------------------------------------------------
 * External post URL (task section 15)
 * -----------------------------------------------------------------------------
 * The documented threads_publish response is `{ "id": "<THREADS_MEDIA_ID>" }`
 * only — no username, no permalink, no field this codebase could build a
 * followable URL from without guessing. Unlike X (which has a documented,
 * username-independent `/i/web/status/{id}` form), Threads has no
 * equivalent. externalPostUrl is therefore ALWAYS null here — only
 * externalPostId is ever stored — per this task's own "do not guess
 * Threads usernames/permalinks" instruction.
 */

import "server-only";

import {
  publishFailure,
  publishSuccess,
  type PublishResult,
  type SocialPublishInput,
  type SocialPublisher,
} from "@/social/publisher";

import { publishThreadsPost } from "./client";
import { getThreadsUserId, isThreadsPublisherConfigured } from "./config";
import { EnvThreadsAccessTokenProvider, type ThreadsAccessTokenProvider } from "./token-provider";

export class ThreadsPublisher implements SocialPublisher {
  readonly platform = "threads" as const;

  constructor(private readonly tokenProvider: ThreadsAccessTokenProvider = new EnvThreadsAccessTokenProvider()) {}

  async publish(post: SocialPublishInput): Promise<PublishResult> {
    if (!isThreadsPublisherConfigured()) {
      return publishFailure({
        retryable: false,
        providerErrorCode: "unavailable",
        safeErrorSummary: "Threads publisher is not configured.",
      });
    }

    const userId = getThreadsUserId();
    const accessToken = await this.tokenProvider.getAccessToken();

    if (userId === null || accessToken === null) {
      return publishFailure({
        retryable: false,
        providerErrorCode: "unavailable",
        safeErrorSummary: "Threads publisher has no user id/access token available.",
      });
    }

    const result = await publishThreadsPost(userId, accessToken, post.caption, post.imageUrl);

    if (result.ok) {
      return publishSuccess({ externalPostId: result.id, externalPostUrl: null });
    }

    return publishFailure({
      retryable: result.retryable,
      providerErrorCode: result.providerErrorCode,
      safeErrorSummary: result.safeErrorSummary,
    });
  }
}

/**
 * XPublisher — the SocialPublisher implementation for "x". Ties together
 * config readiness, the token provider, and the HTTP client — this file
 * itself has NO fetch/HTTP-detail knowledge (see client.ts) and NO
 * X-API-URL knowledge (also client.ts). Owns only: "is this configured",
 * "get the token", "call the client", "map the result into PublishResult",
 * "build the external URL".
 */

import "server-only";

import {
  publishFailure,
  publishSuccess,
  type PublishResult,
  type SocialPublishInput,
  type SocialPublisher,
} from "@/social/publisher";

import { createXPost } from "./client";
import { isXPublisherConfigured } from "./config";
import { EnvXAccessTokenProvider, type XAccessTokenProvider } from "./token-provider";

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

  constructor(private readonly tokenProvider: XAccessTokenProvider = new EnvXAccessTokenProvider()) {}

  async publish(post: SocialPublishInput): Promise<PublishResult> {
    if (!isXPublisherConfigured()) {
      return publishFailure({
        retryable: false,
        providerErrorCode: "unavailable",
        safeErrorSummary: "X publisher is not configured.",
      });
    }

    const accessToken = await this.tokenProvider.getAccessToken();

    if (accessToken === null) {
      return publishFailure({
        retryable: false,
        providerErrorCode: "unavailable",
        safeErrorSummary: "X publisher has no access token available.",
      });
    }

    const result = await createXPost(post.caption, accessToken);

    if (result.ok) {
      return publishSuccess({ externalPostId: result.id, externalPostUrl: buildXPostUrl(result.id) });
    }

    return publishFailure({
      retryable: result.retryable,
      providerErrorCode: result.providerErrorCode,
      safeErrorSummary: result.safeErrorSummary,
    });
  }
}

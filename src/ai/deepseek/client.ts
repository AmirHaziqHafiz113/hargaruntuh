/**
 * Smallest reusable server-only DeepSeek client (Part J). DeepSeek exposes
 * an OpenAI-compatible chat-completions API, so this is a small fetch-based
 * adapter rather than a new SDK dependency — no `openai` package exists in
 * this project (see package.json) and this codebase's established pattern
 * for third-party HTTP calls is already a hand-rolled fetch wrapper (see
 * src/social/providers/*). Reuses the EXISTING generic
 * fetchWithTimeout/parseJsonSafely/truncateForSummary helpers
 * (src/social/providers/shared/fetch-with-timeout.ts) rather than
 * reinventing timeout/abort mechanics.
 *
 * Every caller (Retailer Scout today, DealVerifier/DealJudge later — see
 * Part M) goes through this ONE module. AI is an enhancement, never an
 * infrastructure dependency: a missing key, timeout, rate limit, HTTP
 * error, or malformed JSON body all resolve to a typed, non-throwing
 * result — callers degrade gracefully (Part K).
 *
 * -----------------------------------------------------------------------------
 * invalid_response incident (root cause) — read before touching this file
 * -----------------------------------------------------------------------------
 * Production logged `status:"invalid_response"` at latencyMs≈15270 — a real,
 * slow round trip, not a timeout/network failure. DeepSeek's `-reasoner`-
 * style "thinking" behavior can spend most of the response budget on
 * internal reasoning before ever emitting the actual answer; combined with
 * `response_format:{type:"json_object"}`, this can come back with
 * `choices[0].message.content` EMPTY (the model exhausted max_tokens on
 * reasoning, or JSON mode's own content field legitimately came back blank)
 * while the HTTP envelope itself is perfectly well-formed — the old code
 * collapsed "envelope parsed fine but content missing" into the same opaque
 * `invalid_response` as "the whole body wasn't even JSON", making the two
 * failure modes indistinguishable from the log line alone. Fixed by: (1)
 * explicitly disabling `thinking` for structured-output callers by default,
 * (2) splitting what used to be one catch-all outcome into a precise
 * `reason` taxonomy (see DeepSeekFailureReason below) so future incidents
 * are diagnosable from the log line alone, and (3) allowing exactly one
 * retry specifically for `empty_content` (DeepSeek's own JSON-mode docs
 * note content can legitimately come back empty on an isolated call).
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely, truncateForSummary } from "@/social/providers/shared/fetch-with-timeout";
import { getEnforcingRequestMeter } from "@/lib/observability/request-meter";
import { recordServiceUsageEvent } from "@/lib/observability/usage-events";

import { getDeepSeekConfig, type DeepSeekEnv } from "./config";

export type DeepSeekChatStatus =
  | "ok"
  | "not_configured"
  | "timeout"
  | "network_error"
  | "rate_limited"
  | "http_error"
  | "invalid_response";

/**
 * Fine-grained, SAFE-to-log reason codes — never derived from raw response
 * bodies/prompts, only from the shape of the (already-typed) envelope. This
 * is the client's own (HTTP/envelope-level) vocabulary; Retailer Scout adds
 * two more content-level reasons on top (`schema_invalid`, `invented_url` —
 * see src/ai/retailer-scout/types.ts's RetailerScoutFailureReason) rather
 * than this module trying to know about candidate-URL validation.
 */
export const DEEPSEEK_FAILURE_REASONS = [
  "missing_choices",
  "missing_message",
  "empty_content",
  "invalid_json",
  "http_401",
  "http_429",
  "http_5xx",
  "timeout",
  "network_error",
] as const;
export type DeepSeekFailureReason = (typeof DEEPSEEK_FAILURE_REASONS)[number];

export interface DeepSeekChatUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface DeepSeekChatResult {
  status: DeepSeekChatStatus;
  /** Set whenever status !== "ok" — the precise diagnosis a bare status can't carry. */
  reason?: DeepSeekFailureReason;
  /** The assistant message content (raw JSON text — caller parses/validates it). Present only when status === "ok". */
  content?: string;
  httpStatus?: number;
  /** `choices[0].finish_reason` verbatim (e.g. "stop", "length") — safe, short, useful for diagnosing empty_content (a "length" finish with empty content means max_tokens was exhausted before any answer text). */
  finishReason?: string | null;
  contentLength?: number;
  usage?: DeepSeekChatUsage;
  latencyMs: number;
}

export interface CallDeepSeekChatJSONInput {
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  timeoutMs: number;
  /** Which feature is calling (e.g. "deal_verifier", "retailer_scout", "deal_judge") — logged verbatim as `aiOperation` (see logCall below) so production logs distinguish callers instead of every AI call appearing as one indistinguishable `[deepseek] call` line. */
  operation: string;
  /**
   * Defaults to `{ type: "disabled" }` — see this module's own incident doc
   * above. A future caller that genuinely wants DeepSeek's reasoning mode
   * (unlikely for a strict-JSON structured-output call) can override this.
   */
  thinking?: { type: "disabled" };
  /** Injectable for tests; defaults to process.env via getDeepSeekConfig. */
  env?: DeepSeekEnv;
}

interface DeepSeekChatCompletionResponse {
  choices?: Array<{ message?: { content?: string }; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

/**
 * One log line per call — never the API key, Authorization header, raw
 * HTML, or full prompts. Every field here is a bounded count/enum/short
 * string. Also durably records the same shape to `service_usage_events`
 * (Admin Product Freshness & Cost Monitoring) — see
 * src/lib/observability/usage-events.ts's own doc for why this is a
 * harmless best-effort no-op until that table's migration is applied.
 */
async function logCall(model: string, operation: string, result: DeepSeekChatResult): Promise<void> {
  console.log("[deepseek] call", {
    aiProvider: "deepseek",
    aiModel: model,
    aiOperation: operation,
    status: result.status,
    responseReason: result.reason,
    httpStatus: result.httpStatus,
    finishReason: result.finishReason,
    contentLength: result.contentLength,
    promptTokens: result.usage?.inputTokens,
    completionTokens: result.usage?.outputTokens,
    totalTokens: result.usage?.totalTokens,
    latencyMs: result.latencyMs,
  });

  await recordServiceUsageEvent({
    service: "deepseek",
    operation,
    status: result.status,
    inputUnits: result.usage?.inputTokens ?? null,
    outputUnits: result.usage?.outputTokens ?? null,
    latencyMs: result.latencyMs,
  });
}

async function performOnce(
  baseUrl: string,
  apiKey: string,
  model: string,
  input: CallDeepSeekChatJSONInput
): Promise<{ result: DeepSeekChatResult; retryable: boolean }> {
  const startedAt = Date.now();

  const timed = await fetchWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: input.systemPrompt },
          { role: "user", content: input.userPrompt },
        ],
        response_format: { type: "json_object" },
        max_tokens: input.maxOutputTokens,
        thinking: input.thinking ?? { type: "disabled" },
      }),
    },
    input.timeoutMs
  );

  const latencyMs = Date.now() - startedAt;

  if (timed.kind === "timeout") {
    return { result: { status: "timeout", reason: "timeout", latencyMs }, retryable: true };
  }

  if (timed.kind === "network_error") {
    return { result: { status: "network_error", reason: "network_error", latencyMs }, retryable: true };
  }

  const response = timed.response;

  if (response.status === 401) {
    return { result: { status: "http_error", reason: "http_401", httpStatus: response.status, latencyMs }, retryable: false };
  }

  if (response.status === 429) {
    return { result: { status: "rate_limited", reason: "http_429", httpStatus: response.status, latencyMs }, retryable: false };
  }

  if (response.status >= 500) {
    return { result: { status: "http_error", reason: "http_5xx", httpStatus: response.status, latencyMs }, retryable: true };
  }

  if (!response.ok) {
    return { result: { status: "http_error", httpStatus: response.status, latencyMs }, retryable: false };
  }

  const body = await parseJsonSafely(response);

  if (body === null || typeof body !== "object") {
    return { result: { status: "invalid_response", reason: "invalid_json", latencyMs }, retryable: false };
  }

  const parsed = body as DeepSeekChatCompletionResponse;
  const choice = parsed.choices?.[0];

  if (!Array.isArray(parsed.choices) || parsed.choices.length === 0 || !choice) {
    return { result: { status: "invalid_response", reason: "missing_choices", latencyMs }, retryable: false };
  }

  const message = choice.message;

  if (!message) {
    return { result: { status: "invalid_response", reason: "missing_message", latencyMs }, retryable: false };
  }

  const finishReason = choice.finish_reason ?? null;
  const content = message.content;

  if (typeof content !== "string" || content.trim().length === 0) {
    // DeepSeek's own JSON-mode behavior can legitimately return empty
    // content on an isolated call (see this module's own incident doc) —
    // retryable exactly once, never treated the same as a malformed body.
    return {
      result: { status: "invalid_response", reason: "empty_content", finishReason, contentLength: content?.length ?? 0, latencyMs },
      retryable: true,
    };
  }

  const usage: DeepSeekChatUsage = {
    inputTokens: parsed.usage?.prompt_tokens ?? 0,
    outputTokens: parsed.usage?.completion_tokens ?? 0,
    totalTokens: parsed.usage?.total_tokens ?? (parsed.usage?.prompt_tokens ?? 0) + (parsed.usage?.completion_tokens ?? 0),
  };

  return {
    result: { status: "ok", content, finishReason, contentLength: content.length, usage, latencyMs },
    retryable: false,
  };
}

/**
 * Calls DeepSeek's OpenAI-compatible chat-completions endpoint once, asking
 * for a strict JSON object response with reasoning/"thinking" disabled.
 * ONE retry maximum — for a transient failure (timeout/network error/5xx)
 * OR an empty-content response — never for a malformed/wrongly-shaped model
 * output (Part K/J: "do not retry malformed model output repeatedly"; see
 * this module's own incident doc for why empty_content specifically IS
 * retried).
 */
export async function callDeepSeekChatJSON(input: CallDeepSeekChatJSONInput): Promise<DeepSeekChatResult> {
  const config = getDeepSeekConfig(input.env);

  if (!config) {
    return { status: "not_configured", latencyMs: 0 };
  }

  const first = await performOnce(config.baseUrl, config.apiKey, config.model, input);

  if (!first.retryable) {
    await logCall(config.model, input.operation, first.result);

    return first.result;
  }

  // On a metered invocation (Cloudflare Workers Free: 50 external subrequests) a retry is OPTIONAL
  // work: only take it if the capacity reserved for mandatory steps stays intact.
  const meter = getEnforcingRequestMeter();

  if (meter && !meter.canSpendOptional(1)) {
    await logCall(config.model, input.operation, first.result);

    return first.result;
  }

  const second = await performOnce(config.baseUrl, config.apiKey, config.model, input);

  await logCall(config.model, input.operation, second.result);

  return second.result;
}

// Re-exported so callers building error summaries don't need a separate
// import for a helper this module already depends on.
export { truncateForSummary };

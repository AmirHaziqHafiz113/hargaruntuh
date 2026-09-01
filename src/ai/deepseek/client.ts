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
 */

import "server-only";

import { fetchWithTimeout, parseJsonSafely, truncateForSummary } from "@/social/providers/shared/fetch-with-timeout";

import { getDeepSeekConfig, type DeepSeekEnv } from "./config";

export type DeepSeekChatStatus =
  | "ok"
  | "not_configured"
  | "timeout"
  | "network_error"
  | "rate_limited"
  | "http_error"
  | "invalid_response";

export interface DeepSeekChatUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface DeepSeekChatResult {
  status: DeepSeekChatStatus;
  /** The assistant message content (raw JSON text — caller parses/validates it). Present only when status === "ok". */
  content?: string;
  httpStatus?: number;
  usage?: DeepSeekChatUsage;
  latencyMs: number;
}

export interface CallDeepSeekChatJSONInput {
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  timeoutMs: number;
  /** Injectable for tests; defaults to process.env via getDeepSeekConfig. */
  env?: DeepSeekEnv;
}

interface DeepSeekChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** One log line per call — never the API key. Console-based, matching this codebase's existing operational logging (discovery-runner.ts, register-watch-url.ts). */
function logCall(model: string, result: DeepSeekChatResult): void {
  console.log("[deepseek] call", {
    aiProvider: "deepseek",
    aiModel: model,
    status: result.status,
    httpStatus: result.httpStatus,
    inputTokens: result.usage?.inputTokens,
    outputTokens: result.usage?.outputTokens,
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
      }),
    },
    input.timeoutMs
  );

  const latencyMs = Date.now() - startedAt;

  if (timed.kind === "timeout") {
    return { result: { status: "timeout", latencyMs }, retryable: true };
  }

  if (timed.kind === "network_error") {
    return { result: { status: "network_error", latencyMs }, retryable: true };
  }

  const response = timed.response;

  if (response.status === 429) {
    return { result: { status: "rate_limited", httpStatus: response.status, latencyMs }, retryable: false };
  }

  if (response.status >= 500) {
    return { result: { status: "http_error", httpStatus: response.status, latencyMs }, retryable: true };
  }

  if (!response.ok) {
    return { result: { status: "http_error", httpStatus: response.status, latencyMs }, retryable: false };
  }

  const body = await parseJsonSafely(response);

  if (body === null || typeof body !== "object") {
    return { result: { status: "invalid_response", latencyMs }, retryable: false };
  }

  const parsed = body as DeepSeekChatCompletionResponse;
  const content = parsed.choices?.[0]?.message?.content;

  if (typeof content !== "string" || content.trim().length === 0) {
    return { result: { status: "invalid_response", latencyMs }, retryable: false };
  }

  const usage: DeepSeekChatUsage = {
    inputTokens: parsed.usage?.prompt_tokens ?? 0,
    outputTokens: parsed.usage?.completion_tokens ?? 0,
  };

  return { result: { status: "ok", content, usage, latencyMs }, retryable: false };
}

/**
 * Calls DeepSeek's OpenAI-compatible chat-completions endpoint once, asking
 * for a strict JSON object response. ONE retry maximum, and only for
 * transient failures (timeout/network error/5xx) — never for a malformed
 * model output (Part K/J: "do not retry malformed model output
 * repeatedly").
 */
export async function callDeepSeekChatJSON(input: CallDeepSeekChatJSONInput): Promise<DeepSeekChatResult> {
  const config = getDeepSeekConfig(input.env);

  if (!config) {
    return { status: "not_configured", latencyMs: 0 };
  }

  const first = await performOnce(config.baseUrl, config.apiKey, config.model, input);

  if (!first.retryable) {
    logCall(config.model, first.result);

    return first.result;
  }

  const second = await performOnce(config.baseUrl, config.apiKey, config.model, input);

  logCall(config.model, second.result);

  return second.result;
}

// Re-exported so callers building error summaries don't need a separate
// import for a helper this module already depends on.
export { truncateForSummary };

/**
 * A fake of everything the Apify Shopee Run Now path talks to over `fetch`:
 * Supabase (PostgREST + auth), Apify, Tavily, DeepSeek and retailer pages. It is
 * installed as globalThis.fetch BEFORE the app modules load, so the REAL
 * Supabase client, the REAL request meter, and every real call site run
 * unmodified — the only fake is the network at the very bottom.
 *
 * Every request is recorded with the service it was addressed to, so a test can
 * assert how many EXTERNAL subrequests each service really received (the
 * number Cloudflare counts), instead of trusting hand-maintained arithmetic.
 */

type Row = Record<string, unknown>;

export type ServiceKind = "supabase" | "supabase_auth" | "apify" | "tavily" | "deepseek" | "retailer" | "other";

export interface RecordedRequest {
  service: ServiceKind;
  method: string;
  url: string;
  /** For supabase: the table. For deepseek: judge | identity | match | other. */
  detail: string;
}

export interface FakeEdgeOptions {
  apifyItems: Row[];
  tavilyResults?: Array<{ title: string; url: string }>;
  /** Product title every retailer page reports. */
  retailerPageTitle?: string;
  retailerPrice?: number;
  /** Every retailer URL answers with ONE redirect to its canonical URL first. */
  retailerRedirects?: boolean;
  judgeVerdict?: { verdict: "IGNORE" | "WATCH" | "STRONG_DEAL"; score: number; reason: string };
  identityOutcome?: "SAME_PRODUCT" | "DIFFERENT_PRODUCT" | "UNCERTAIN";
  seed?: Record<string, Row[]>;
  /** What the discovery planner's DeepSeek call answers, given the candidate target ids. Default: the SECOND candidate. A string is returned verbatim (malformed output). */
  discoveryAnswer?: (candidateIds: string[]) => unknown;
  /** Make the discovery DeepSeek call fail with this HTTP status. */
  discoveryHttpFailure?: number;
}

const JSON_HEADERS = { "content-type": "application/json" };

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  const headers = init?.headers;

  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) return headers.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1] ?? null;

  const match = Object.entries(headers as Record<string, string>).find(([key]) => key.toLowerCase() === name.toLowerCase());

  return match ? match[1] : null;
}

function matchesFilter(row: Row, column: string, expression: string): boolean {
  if (column.includes(".") || column === "or" || column === "and") return true; // embedded / logical filters are not modelled

  const value = row[column];
  const dot = expression.indexOf(".");
  const op = expression.slice(0, dot);
  const operand = expression.slice(dot + 1);
  const text = value === null || value === undefined ? null : String(value);

  switch (op) {
    case "eq":
      return text === operand;
    case "neq":
      return text !== operand;
    case "is":
      return operand === "null" ? text === null : text === operand;
    case "in": {
      const items = operand.replace(/^\(|\)$/g, "").split(",").map((item) => item.replace(/^"|"$/g, ""));

      return text !== null && items.includes(text);
    }
    case "gte":
      return text !== null && text >= operand;
    case "lte":
      return text !== null && text <= operand;
    case "gt":
      return text !== null && text > operand;
    case "lt":
      return text !== null && text < operand;
    case "ilike": {
      const pattern = new RegExp(`^${operand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "i");

      return text !== null && pattern.test(text);
    }
    default:
      return true;
  }
}

export function createFakeEdge(options: FakeEdgeOptions) {
  const requests: RecordedRequest[] = [];
  const tables: Record<string, Row[]> = {};
  let idCounter = 0;

  for (const [table, rows] of Object.entries(options.seed ?? {})) {
    tables[table] = rows.map((row) => ({ ...row }));
  }

  const table = (name: string): Row[] => (tables[name] ??= []);
  const nextId = (name: string): string | number => {
    idCounter += 1;

    return name === "price_history" || name === "service_usage_events" ? idCounter : `00000000-0000-4000-8000-${String(idCounter).padStart(12, "0")}`;
  };

  function postgrest(tableName: string, url: URL, method: string, init: RequestInit | undefined): Response {
    const rows = table(tableName);
    const accept = headerOf(init, "accept") ?? "";
    const prefer = headerOf(init, "prefer") ?? "";
    const wantsObject = accept.includes("application/vnd.pgrst.object+json");
    const wantsRepresentation = prefer.includes("return=representation");
    const filters: Array<[string, string]> = [];

    for (const [key, value] of url.searchParams) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(key)) continue;
      filters.push([key, value]);
    }

    const matching = (): Row[] => rows.filter((row) => filters.every(([column, expression]) => matchesFilter(row, column, expression)));
    const respond = (data: Row[], status = 200): Response => {
      if (wantsObject) {
        return data.length === 1 ? json(data[0], status) : json({ code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned", details: "", hint: null }, 406);
      }

      return json(data, status);
    };

    if (method === "HEAD") {
      // `select(..., { count: "exact", head: true })`: supabase-js reads the total from Content-Range.
      return new Response(null, { status: 200, headers: { "content-range": `*/${matching().length}` } });
    }

    if (method === "GET") {
      const limit = Number(url.searchParams.get("limit") ?? "1000");
      const selected = matching().slice(0, limit);

      // Minimal embedded-resource support: `target:discovery_targets ( enabled )` on discovery_selections.
      if (tableName === "discovery_selections" && (url.searchParams.get("select") ?? "").includes("discovery_targets")) {
        return respond(selected.map((row) => ({ ...row, target: (tables.discovery_targets ?? []).find((candidate) => candidate.id === row.target_id) ?? null })));
      }

      return respond(selected);
    }

    if (method === "POST") {
      const body = JSON.parse(String(init?.body ?? "[]")) as Row | Row[];
      const inserted = (Array.isArray(body) ? body : [body]).map((row) => {
        const created: Row = { id: nextId(tableName), created_at: new Date().toISOString(), ...row };

        rows.push(created);

        return created;
      });

      return wantsRepresentation ? respond(inserted, 201) : new Response(null, { status: 201 });
    }

    if (method === "PATCH") {
      const patch = JSON.parse(String(init?.body ?? "{}")) as Row;
      const updated = matching();

      for (const row of updated) Object.assign(row, patch);

      return wantsRepresentation ? respond(updated, 200) : new Response(null, { status: 204 });
    }

    return json({ message: `unsupported ${method}` }, 405);
  }

  function deepseek(body: string): Response {
    const parsed = JSON.parse(body) as { messages: Array<{ role: string; content: string }> };
    const system = parsed.messages.find((message) => message.role === "system")?.content ?? "";
    let content: unknown;
    let kind = "other";

    if (system.includes("which product search")) {
      kind = "discovery";

      const ids = (JSON.parse(parsed.messages.find((message) => message.role === "user")?.content ?? "{}") as { candidates?: Array<{ targetId: string }> }).candidates?.map((c) => c.targetId) ?? [];

      requests[requests.length - 1].detail = kind;

      if (options.discoveryHttpFailure) return json({ error: "down" }, options.discoveryHttpFailure);

      const answer = options.discoveryAnswer ? options.discoveryAnswer(ids) : { targetId: ids[1] ?? ids[0], reason: "Explore an under-tested category.", strategy: "exploration" };

      return json({ choices: [{ message: { content: typeof answer === "string" ? answer : JSON.stringify(answer) }, finish_reason: "stop" }], usage: { prompt_tokens: 300, completion_tokens: 40, total_tokens: 340 } });
    }

    if (system.includes("Shopee Deal Judge")) {
      kind = "judge";
      content = options.judgeVerdict ?? { verdict: "WATCH", score: 40, reason: "Not strong enough." };
    } else if (system.includes("possibly different online retailers")) {
      kind = "identity";
      content = { outcome: options.identityOutcome ?? "DIFFERENT_PRODUCT", reason: "fake" };
    } else if (system.includes("e-commerce product titles")) {
      kind = "match";
      content = { outcome: "UNCERTAIN", reason: "fake" };
    } else {
      content = { verdict: "UNCERTAIN", confidence: 0, reason: "fake" };
    }

    requests[requests.length - 1].detail = kind;

    return json({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
  }

  function retailerPage(url: URL): Response {
    if (options.retailerRedirects && !url.searchParams.has("final")) {
      const target = new URL(url);

      target.searchParams.set("final", "1");

      return new Response(null, { status: 302, headers: { location: target.href } });
    }

    const title = options.retailerPageTitle ?? "Logitech G Pro X Headset";
    const price = options.retailerPrice ?? 299;
    const ld = JSON.stringify({ "@context": "https://schema.org", "@type": "Product", name: title, offers: { "@type": "Offer", price: String(price), priceCurrency: "MYR", availability: "https://schema.org/InStock" } });

    return new Response(`<html><head><title>${title}</title><script type="application/ld+json">${ld}</script></head><body><h1>${title}</h1></body></html>`, { status: 200, headers: { "content-type": "text/html" } });
  }

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    let service: ServiceKind = "retailer";
    let detail = url.hostname;

    if (url.hostname.endsWith("supabase.co")) {
      service = url.pathname.startsWith("/auth/") ? "supabase_auth" : "supabase";
      detail = url.pathname.startsWith("/rest/v1/") ? url.pathname.replace("/rest/v1/", "") : url.pathname;
    } else if (url.hostname === "api.apify.com") {
      service = "apify";
    } else if (url.hostname === "api.tavily.com") {
      service = "tavily";
    } else if (url.hostname === "api.deepseek.com") {
      service = "deepseek";
    }

    requests.push({ service, method, url: url.href, detail });

    if (service === "supabase_auth") return json({ id: "admin-user", email: "admin@example.com" });
    if (service === "supabase") return postgrest(detail, url, method, init);
    if (service === "apify") return json(options.apifyItems);
    if (service === "tavily") {
      return json({ results: (options.tavilyResults ?? []).map((result) => ({ ...result, content: "x" })) });
    }
    if (service === "deepseek") return deepseek(String(init?.body ?? "{}"));

    return retailerPage(url);
  };

  return {
    fetch: fetchImpl,
    tables,
    requests,
    count: (service?: ServiceKind) => requests.filter((request) => !service || request.service === service).length,
    countDeepseek: (kind: string) => requests.filter((request) => request.service === "deepseek" && request.detail === kind).length,
    countSupabase: (tableName: string, method?: string) => requests.filter((request) => request.service === "supabase" && request.detail === tableName && (!method || request.method === method)).length,
  };
}

export type FakeEdge = ReturnType<typeof createFakeEdge>;

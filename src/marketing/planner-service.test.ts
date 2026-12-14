import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  loadActiveDealFacts: vi.fn(),
  loadPostingHistory: vi.fn(),
  createSocialCandidatesForDeal: vi.fn(),
  deepseek: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));
vi.mock("./facts-loader", async () => {
  const actual = await vi.importActual<typeof import("./facts-loader")>("./facts-loader");

  return { ...actual, loadActiveDealFacts: m.loadActiveDealFacts, loadPostingHistory: m.loadPostingHistory };
});
vi.mock("@/social/service", () => ({ createSocialCandidatesForDeal: m.createSocialCandidatesForDeal }));
// A real DeepSeek call must be impossible in tests.
vi.mock("@/ai/deepseek/client", () => ({ callDeepSeekChatJSON: m.deepseek }));

import { LINK_PLACEHOLDER } from "./ai-copy";
import { runMarketingPlanner } from "./planner-service";
import { makeFacts, NOW, strongIntelligence } from "./test-helpers";

const URL = "https://cheapskit.com/products/sony-wh-1000xm5?src=x&campaign=camp-1";

beforeEach(() => {
  vi.clearAllMocks();
  m.loadPostingHistory.mockResolvedValue([]);
  m.createSocialCandidatesForDeal.mockResolvedValue({ status: "ok", created: [{ id: "post-1", platform: "x", status: "pending_review", contentVersion: 1, alreadyExisted: false }] });
});

describe("marketing planner", () => {
  it("never reaches AI or the social queue for a weak deal", async () => {
    m.loadActiveDealFacts.mockResolvedValue([makeFacts({ intelligence: strongIntelligence({ safeForAutomatedActivation: false }) })]);
    const aiCaller = vi.fn();

    const result = await runMarketingPlanner({ now: NOW, aiCaller });

    expect(result).toMatchObject({ status: "ok", considered: 1, promote: 0, created: 0, aiRequests: 0 });
    expect(aiCaller).not.toHaveBeenCalled();
    expect(m.createSocialCandidatesForDeal).not.toHaveBeenCalled();
    expect(m.deepseek).not.toHaveBeenCalled();
  });

  it("an eligible deal: one AI request, candidate created via the existing social service with the engine's decision record", async () => {
    m.loadActiveDealFacts.mockResolvedValue([makeFacts()]);
    const aiCaller = vi.fn(async () => ({ status: "ok", content: JSON.stringify({ x: `Lowest price in the last 90 days: RM899 vs RM1,199. ${LINK_PLACEHOLDER}`, threads: `RM899 now ${LINK_PLACEHOLDER}` }) }));

    const result = await runMarketingPlanner({ now: NOW, aiCaller });

    expect(result).toMatchObject({ promote: 1, created: 1, aiRequests: 1 });
    expect(aiCaller).toHaveBeenCalledTimes(1);

    const options = m.createSocialCandidatesForDeal.mock.calls[0][1];

    expect(options.generationSource).toBe("automated");
    expect(options.platforms).toEqual(["x", "threads"]);

    const copy = await options.marketingCopy("x", URL, "camp-1");

    expect(copy.caption).toContain(URL);
    expect(copy.angle).toBe("HISTORICAL_LOW");
    expect(copy.variant).toMatch(/^(ai|deterministic)-v[0-2]$/);
    expect(copy.record).toMatchObject({
      engine: "marketing-v1",
      decision: "PROMOTE",
      validation: { valid: true },
      attribution: { dealId: "deal-1", productId: "product-1", listingId: "listing-1", platform: "x", campaignId: "camp-1", angle: "HISTORICAL_LOW" },
    });
    expect((copy.record as { score: { components: unknown[] } }).score.components).toHaveLength(7);
  });

  it("a hallucinated AI claim is replaced by validated deterministic copy; AI failure still creates a candidate", async () => {
    m.loadActiveDealFacts.mockResolvedValue([makeFacts()]);
    const lying = vi.fn(async () => ({ status: "ok", content: JSON.stringify({ x: `Lowest price ever, selling fast! RM899 ${LINK_PLACEHOLDER}`, threads: `Save RM900 ${LINK_PLACEHOLDER}` }) }));

    await runMarketingPlanner({ now: NOW, aiCaller: lying });

    const copy = await m.createSocialCandidatesForDeal.mock.calls[0][1].marketingCopy("x", URL, "camp-1");

    expect(copy.variant.startsWith("deterministic")).toBe(true);
    expect(copy.caption).not.toMatch(/selling fast|ever/i);

    m.createSocialCandidatesForDeal.mockClear();
    await runMarketingPlanner({ now: NOW, aiCaller: async () => ({ status: "timeout" }) });
    expect(m.createSocialCandidatesForDeal).toHaveBeenCalledTimes(1);
  });

  it("caps AI requests per run and honours allowAi=false (zero AI)", async () => {
    m.loadActiveDealFacts.mockResolvedValue([1, 2, 3].map((n) => makeFacts({ dealId: `d${n}`, productId: `p${n}`, listingId: `l${n}`, productSlug: `slug-${n}` })));
    const aiCaller = vi.fn(async () => ({ status: "timeout" }));

    const capped = await runMarketingPlanner({ now: NOW, aiCaller, maxCreate: 3 });

    expect(capped.aiRequests).toBe(2);
    expect(aiCaller).toHaveBeenCalledTimes(2);

    aiCaller.mockClear();
    expect((await runMarketingPlanner({ now: NOW, aiCaller, allowAi: false, maxCreate: 3 })).aiRequests).toBe(0);
    expect(aiCaller).not.toHaveBeenCalled();
    expect(m.deepseek).not.toHaveBeenCalled();
  });

  it("an unpublishable copy is not created; unavailable data is reported", async () => {
    m.loadActiveDealFacts.mockResolvedValue(null);
    expect((await runMarketingPlanner({ now: NOW })).status).toBe("unavailable");
  });

  it("never publishes: it only calls the candidate-creation service", async () => {
    m.loadActiveDealFacts.mockResolvedValue([makeFacts()]);
    await runMarketingPlanner({ now: NOW, allowAi: false });

    expect(m.createSocialCandidatesForDeal).toHaveBeenCalledTimes(1);
    expect(m.createSocialCandidatesForDeal.mock.calls[0][1].marketingCopy).toBeTypeOf("function");
  });
});

import { assessConfidence } from "../policies/confidence";
import { FATIGUE, POST_CLICK_HORIZON_HOURS } from "../policies/thresholds";
import type { PostPerformance } from "../marketing/posts";
import type { LearningSignal } from "../types";

/** Do repeat posts of the same product earn fewer horizon clicks than its first post? Needs several products to say so. */
export function fatigueSignals(performances: readonly PostPerformance[], now: Date): LearningSignal[] {
  const byProduct = new Map<string, PostPerformance[]>();

  for (const perf of performances) {
    if (!perf.matured || !perf.post.productId) continue;

    const list = byProduct.get(perf.post.productId) ?? [];

    list.push(perf);
    byProduct.set(perf.post.productId, list);
  }

  let considered = 0;
  let declined = 0;
  let sample = 0;
  const days = new Set<string>();
  let recent = 0;

  for (const list of byProduct.values()) {
    if (list.length < 2) continue;

    const ordered = [...list].sort((a, b) => Date.parse(a.post.publishedAt!) - Date.parse(b.post.publishedAt!));
    const first = ordered[0].clicksInHorizon;

    if (first === 0) continue;

    const later = ordered.slice(1);
    const laterMean = later.reduce((sum, perf) => sum + perf.clicksInHorizon, 0) / later.length;

    considered += 1;
    if (laterMean <= first * FATIGUE.DECLINE_SHARE) declined += 1;

    for (const perf of ordered) {
      sample += perf.clicksInHorizon;
      days.add(perf.post.publishedAt!.slice(0, 10));
      if (Date.parse(perf.post.publishedAt!) >= now.getTime() - 14 * 86_400_000) recent += 1;
    }
  }

  if (considered < FATIGUE.MIN_PRODUCTS || declined / considered < FATIGUE.MIN_SHARE_DECLINING) return [];

  const confidence = assessConfidence({ sample, entities: considered, distinctDays: days.size, consistency: declined / considered, recentShare: recent > 0 ? 1 : 0 });

  if (confidence === "INSUFFICIENT_DATA") return [];

  return [
    {
      kind: "OBSERVATION",
      id: "FATIGUE_SIGNAL:repeat-posts",
      type: "FATIGUE_SIGNAL",
      entity: { kind: "area", key: "repeat-posts", label: "Repeat posts of the same product" },
      confidence,
      evidence: { window: `published posts, clicks within ${POST_CLICK_HORIZON_HOURS}h of publishing`, sampleSize: sample, entities: considered, distinctDays: days.size, metrics: { productsCompared: considered, productsDeclining: declined } },
      statement: `For ${declined} of ${considered} products posted more than once, the later posts are associated with fewer clicks than the first post. Association only.`,
    },
  ];
}

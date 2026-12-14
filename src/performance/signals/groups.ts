import { assessConfidence } from "../policies/confidence";
import { GROUPS, POST_CLICK_HORIZON_HOURS } from "../policies/thresholds";
import type { GroupPerformance } from "../marketing/posts";
import type { LearningSignal, SignalEntity, SignalType } from "../types";

export interface GroupSignalConfig {
  kind: SignalEntity["kind"];
  /** Noun used in statements, e.g. "angle". */
  area: string;
  outType: SignalType;
  underType?: SignalType;
}

const fmt = (n: number): string => (Math.round(n * 10) / 10).toString();

/**
 * Compares each group (matured published posts) with ALL OTHER groups pooled, on clicks per post inside the fixed
 * post-publish horizon. A signal needs enough posts on both sides AND enough overall evidence (confidence policy).
 * Statements describe association only.
 */
export function groupComparisonSignals(groups: readonly GroupPerformance[], config: GroupSignalConfig): LearningSignal[] {
  const out: LearningSignal[] = [];

  for (const group of groups) {
    if (group.posts < GROUPS.MIN_POSTS_PER_GROUP) continue;

    const others = groups.filter((other) => other.key !== group.key);
    const otherPosts = others.reduce((sum, g) => sum + g.posts, 0);
    const otherClicks = others.reduce((sum, g) => sum + g.clicks, 0);

    if (otherPosts < GROUPS.MIN_POSTS_PER_GROUP) continue;

    const otherCpp = otherClicks / otherPosts;
    const ratio = otherCpp > 0 ? group.clicksPerPost / otherCpp : null;
    const outperforms = otherCpp > 0 ? ratio! >= GROUPS.OUTPERFORM_RATIO : group.clicksPerPost > 0;
    const underperforms = config.underType !== undefined && ratio !== null && ratio <= GROUPS.UNDERPERFORM_RATIO;

    if (!outperforms && !underperforms) continue;

    const consistency = group.postClicks.filter((clicks) => (outperforms ? clicks >= otherCpp : clicks <= otherCpp)).length / group.postClicks.length;
    const confidence = assessConfidence({ sample: group.clicks + otherClicks, entities: group.posts, distinctDays: group.distinctDays, consistency, recentShare: group.recentShare });

    if (confidence === "INSUFFICIENT_DATA") continue;

    const type = outperforms ? config.outType : (config.underType as SignalType);
    const comparison = ratio === null ? "while the other groups had no clicks in that window" : `${fmt(ratio)}× the clicks per post of the other ${config.area}s`;

    out.push({
      kind: "OBSERVATION",
      id: `${type}:${group.key}`,
      type,
      entity: { kind: config.kind, key: group.key, label: group.label },
      confidence,
      evidence: {
        window: `published posts, clicks within ${POST_CLICK_HORIZON_HOURS}h of publishing`,
        sampleSize: group.clicks + otherClicks,
        entities: group.posts,
        distinctDays: group.distinctDays,
        metrics: { groupPosts: group.posts, groupClicks: group.clicks, groupClicksPerPost: group.clicksPerPost, otherPosts, otherClicks, otherClicksPerPost: Math.round(otherCpp * 100) / 100, ratio: ratio === null ? null : Math.round(ratio * 100) / 100, consistency: Math.round(consistency * 100) / 100 },
      },
      statement: `${group.label} posts are ${outperforms ? "associated with more clicks" : "associated with fewer clicks"}: ${fmt(group.clicksPerPost)} per post (${group.posts} posts) vs ${comparison}. Association only; Cheapskit has no impression data to normalise by.`,
    });
  }

  return out;
}

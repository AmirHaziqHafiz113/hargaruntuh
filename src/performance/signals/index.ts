/** Assembles every learning signal. Pure: takes already-computed aggregates, returns OBSERVATIONS only. */

import { compareDimension } from "../affiliate/intelligence";
import { byAngle, byDayPart, byPlatform, byVariant, byWeekPart, groupPosts, type PostPerformance } from "../marketing/posts";
import { GROUPS } from "../policies/thresholds";
import type { AttributedClick, LearningSignal, PerformanceInput } from "../types";
import { discoverySignals } from "./discovery";
import { fatigueSignals } from "./fatigue";
import { groupComparisonSignals } from "./groups";
import { interestSignals } from "./interest";

function insufficient(area: string, key: string, sample: number, entities: number, note: string): LearningSignal {
  return {
    kind: "OBSERVATION",
    id: `INSUFFICIENT_DATA:${key}`,
    type: "INSUFFICIENT_DATA",
    entity: { kind: "area", key, label: area },
    confidence: "INSUFFICIENT_DATA",
    evidence: { window: "see note", sampleSize: sample, entities, distinctDays: 0, metrics: { note } },
    statement: `Not enough evidence yet to draw any conclusion about ${area}. ${note}`,
  };
}

export function buildSignals(input: PerformanceInput, attributed: readonly AttributedClick[], performances: readonly PostPerformance[]): LearningSignal[] {
  const now = input.now;
  const matured = performances.filter((perf) => perf.matured);
  const minPosts = `Needs at least ${GROUPS.MIN_POSTS_PER_GROUP} matured published posts per group; ${matured.length} matured published post(s) exist.`;
  const out: LearningSignal[] = [];

  const areas: Array<{ area: string; key: string; signals: LearningSignal[]; groupsExist: boolean }> = [];
  const add = (area: string, key: string, groups: ReturnType<typeof groupPosts>, signals: LearningSignal[]) => areas.push({ area, key, signals, groupsExist: groups.filter((g) => g.posts >= GROUPS.MIN_POSTS_PER_GROUP).length >= 2 });

  const platformGroups = groupPosts(performances, byPlatform, now);
  const angleGroups = groupPosts(performances, byAngle, now);
  const variantGroups = groupPosts(performances, byVariant, now);
  const dayPartGroups = groupPosts(performances, byDayPart, now);
  const weekPartGroups = groupPosts(performances, byWeekPart, now);

  add("platform performance", "platform", platformGroups, groupComparisonSignals(platformGroups, { kind: "platform", area: "platform", outType: "PLATFORM_OUTPERFORMS" }));
  add("angle performance", "angle", angleGroups, groupComparisonSignals(angleGroups, { kind: "angle", area: "angle", outType: "ANGLE_OUTPERFORMS", underType: "ANGLE_UNDERPERFORMS" }));
  add("variant performance", "variant", variantGroups, groupComparisonSignals(variantGroups, { kind: "variant", area: "variant", outType: "VARIANT_OUTPERFORMS" }));
  add("posting time", "time", dayPartGroups, [
    ...groupComparisonSignals(dayPartGroups, { kind: "time_window", area: "time of day", outType: "TIME_WINDOW_OUTPERFORMS" }),
    ...groupComparisonSignals(weekPartGroups, { kind: "time_window", area: "part of the week", outType: "TIME_WINDOW_OUTPERFORMS" }),
  ]);

  for (const entry of areas) {
    if (entry.signals.length > 0) out.push(...entry.signals);
    else out.push(insufficient(entry.area, entry.key, matured.reduce((sum, perf) => sum + perf.clicksInHorizon, 0), matured.length, entry.groupsExist ? "Groups exist but none clears the difference and confidence thresholds." : minPosts));
  }

  const fatigue = fatigueSignals(performances, now);

  out.push(...fatigue);

  const categories = compareDimension(attributed, "category", now);
  const products = compareDimension(attributed, "product", now);
  const merchants = compareDimension(attributed, "merchant", now);
  const interest = [
    ...interestSignals(categories, { kind: "category", rising: "CATEGORY_RISING", declining: "CATEGORY_DECLINING", area: "category" }),
    ...interestSignals(products, { kind: "product", rising: "PRODUCT_INTEREST_RISING", declining: "PRODUCT_INTEREST_DECLINING", area: "product" }),
    ...interestSignals(merchants, { kind: "merchant", rising: "MERCHANT_INTEREST_RISING", area: "merchant" }),
  ];

  out.push(...interest);

  if (interest.length === 0) out.push(insufficient("click interest trends", "interest", attributed.length, categories.length, "No category, product or merchant shows a 7-day change large and well-sampled enough to report."));

  const discovery = discoverySignals(input.selections, attributed, now);

  out.push(...discovery);

  if (discovery.length === 0) out.push(insufficient("discovery target interest", "discovery", input.selections.length, input.selections.length, "Needs several consumed discovery selections per target with clicks on their listings."));

  return out;
}

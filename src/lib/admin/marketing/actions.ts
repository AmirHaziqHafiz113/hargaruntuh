"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { chooseAngle } from "@/marketing/angles";
import { finalizeCopy, requestAiTemplates } from "@/marketing/ai-copy";
import { isMarketingAiEnabled } from "@/marketing/config";
import { computeEconomics } from "@/marketing/economics";
import { loadActiveDealFacts } from "@/marketing/facts-loader";
import { claimFactsFor, copyInputFor } from "@/marketing/plan";
import { runMarketingPlanner } from "@/marketing/planner-service";
import { isCaptionEditable } from "@/social/lifecycle";
import { isValidUuid } from "@/social/validation";
import type { SocialPostStatus } from "@/social/types";

import type { SocialActionState } from "@/lib/admin/social/types";

/** Runs the planner once (admin-triggered, bounded). Creates review-ready candidates only; publishing stays off. */
export async function runMarketingPlannerAction(_id: string, _prev: SocialActionState): Promise<SocialActionState> {
  await requireAdmin();

  const result = await runMarketingPlanner({});

  revalidatePath("/admin/marketing");
  revalidatePath("/admin/social");

  if (result.status === "unavailable") return { status: "error", message: "Marketing data is unavailable." };

  return { status: "ok" };
}

/**
 * Re-renders a not-yet-approved candidate with the next wording variant (and, when enabled, fresh AI phrasing),
 * re-validating every claim against current evidence. The caption is only replaced if the new copy validates.
 */
export async function regenerateMarketingCopyAction(postId: string, _prev: SocialActionState): Promise<SocialActionState> {
  await requireAdmin();

  if (!isValidUuid(postId)) return { status: "error", message: "Social post not found." };

  const { data, error } = await supabaseAdmin.from("social_posts").select("id, deal_id, platform, status, destination_url, marketing").eq("id", postId).maybeSingle();

  if (error || !data) return { status: "error", message: "Social post not found." };

  const row = data as { id: string; deal_id: string | null; platform: string; status: SocialPostStatus; destination_url: string | null; marketing: { copy?: { variant?: number } } | null };

  if (!isCaptionEditable(row.status)) return { status: "error", message: "Only draft or pending-review posts can be regenerated." };
  if (!row.deal_id || !row.destination_url || (row.platform !== "x" && row.platform !== "threads")) return { status: "error", message: "This post is not an engine-managed X/Threads post." };

  const now = new Date();
  const facts = (await loadActiveDealFacts(40, now))?.find((candidate) => candidate.dealId === row.deal_id);

  if (!facts) return { status: "error", message: "The deal is no longer active, so its copy cannot be regenerated." };

  const economics = computeEconomics(facts, now);
  const angle = chooseAngle(facts, economics);

  if (!angle) return { status: "error", message: "No claim is supported by current evidence." };

  const platform = row.platform;
  const input = copyInputFor(facts, economics, angle, row.destination_url);
  const claimFacts = claimFactsFor(facts, economics, platform, row.destination_url);
  let template: string | undefined;

  if (isMarketingAiEnabled()) {
    const { callDeepSeekChatJSON } = await import("@/ai/deepseek/client");
    const templates = await requestAiTemplates(
      { title: facts.productName, brand: facts.brand, merchant: facts.merchant ?? facts.marketplaceName, currentPrice: facts.currentPrice, economics, angle: angle.angle, evidence: angle.evidence, platforms: [platform] },
      (callInput) => callDeepSeekChatJSON(callInput)
    );

    template = templates?.[platform];
  }

  const nextVariant = (((row.marketing?.copy?.variant ?? 0) + 1) % 3 + 3) % 3;
  const rendered = finalizeCopy({ platform, input, claimFacts, template, variant: nextVariant });

  if (!rendered.validation.valid) return { status: "error", message: "The regenerated copy failed claim validation, so the existing caption was kept." };

  const marketing = { ...(row.marketing ?? {}), regeneratedAt: now.toISOString(), copy: { source: rendered.source, variant: rendered.variant }, validation: rendered.validation };
  const update = await supabaseAdmin.from("social_posts").update({ caption: rendered.text, marketing, marketing_variant: `${rendered.source}-v${rendered.variant}` }).eq("id", postId).eq("status", row.status);

  if (update.error) return { status: "error", message: "Changes could not be saved." };

  revalidatePath("/admin/marketing");

  return { status: "ok" };
}

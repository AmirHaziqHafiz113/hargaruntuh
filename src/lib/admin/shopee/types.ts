import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

export type ShopeeIntakeActionState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "result"; result: AnalyzeShopeeLinkResult };

export const IDLE_SHOPEE_INTAKE_STATE: ShopeeIntakeActionState = { status: "idle" };

import type { AnalyzeShopeeLinkResult } from "@/shopee/types";
import type { ShopeeDealRecheckOutcome } from "@/shopee/recheck";

export type ShopeeIntakeActionState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "result"; result: AnalyzeShopeeLinkResult };

export const IDLE_SHOPEE_INTAKE_STATE: ShopeeIntakeActionState = { status: "idle" };

/** Result of a single "Recheck Now" — see src/lib/admin/shopee/recheck-actions.ts. */
export type ShopeeRecheckActionState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "result"; outcome: ShopeeDealRecheckOutcome };

export const IDLE_SHOPEE_RECHECK_STATE: ShopeeRecheckActionState = { status: "idle" };

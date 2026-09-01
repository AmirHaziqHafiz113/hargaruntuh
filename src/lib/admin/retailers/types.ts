/** View model for the "Add Retailer" action (src/lib/admin/retailers/actions.ts). Same idle/ok/error shape as every other useActionState-driven admin action in this codebase (e.g. ScheduleActionState, SocialActionState). */
export type AddRetailerActionState =
  | { status: "idle" }
  /** `dataSourceId` is set only on a genuine NEW creation — the client uses it to automatically kick off scanRetailerForDealsAction next (Step 0 Part 2). Null for the idempotent "already exists" outcome, where auto-scanning would be a surprising side effect of a duplicate submit. */
  | { status: "ok"; message: string; dataSourceId: string | null }
  | { status: "error"; message: string };

export const IDLE_ADD_RETAILER_STATE: AddRetailerActionState = { status: "idle" };

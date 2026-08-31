/** View model for the "Add Retailer" action (src/lib/admin/retailers/actions.ts). Same idle/ok/error shape as every other useActionState-driven admin action in this codebase (e.g. ScheduleActionState, SocialActionState). */
export type AddRetailerActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

export const IDLE_ADD_RETAILER_STATE: AddRetailerActionState = { status: "idle" };

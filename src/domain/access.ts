import type { Action } from "./reducer";

/** Which code a screen or a change needs. The owner code also opens everything the staff code opens. */
export type Level = "owner" | "staff";

/** Changes made only in Payroll and Settings. */
const OWNER_ACTIONS: ReadonlySet<Action["type"]> = new Set<Action["type"]>([
  "updateSettings", "upsertService", "upsertStaff", "replaceState",
  "saveShift", "deleteShift", "payStaff", "undoPayStaff",
]);

/** null: no code needed. Customers check themselves in on the kiosk. */
export function actionLevel(action: Action | undefined): Level | null {
  if (action?.type === "checkIn") return null;
  return action && OWNER_ACTIONS.has(action.type) ? "owner" : "staff";
}

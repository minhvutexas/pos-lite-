import { reducer, type Action } from "./reducer";
import type { PosState } from "./types";

/**
 * What a salon's plan allows, set by the site owner on /admin.
 * New salons get the free plan: up to 100 customers, gift cards off.
 * The owner raises the customer limit (1,000 to 5,000) when a salon pays, and turns gift cards on.
 */
export type Plan = {
  giftCards: boolean;
  /** null: no limit (the app without the POS server). */
  customerLimit: number | null;
  /** Who to contact to upgrade. */
  contact?: { email: string; phone: string };
};

export const FREE_CUSTOMER_LIMIT = 100;
/** The limits the site owner can pick for a paying salon. */
export const PAID_CUSTOMER_LIMITS = [1000, 2000, 3000, 4000, 5000] as const;
export const CUSTOMER_LIMITS = [FREE_CUSTOMER_LIMIT, ...PAID_CUSTOMER_LIMITS] as const;

export const NO_LIMITS: Plan = { giftCards: true, customerLimit: null };

export class PlanError extends Error {}

/** True when the salon can't add another customer. */
export function atCustomerLimit(state: PosState, plan: Plan): boolean {
  return plan.customerLimit !== null && state.customers.length >= plan.customerLimit;
}

const usesGiftCard = (action: Action) =>
  action?.type === "sellGiftCard" ||
  (action?.type === "payTicket" && Array.isArray(action.payments) && action.payments.some((p) => p?.method === "giftcard"));

/**
 * Checks an action against the plan before the server saves it. Returns the action to save:
 * a kiosk check-in of a new customer at the limit is kept as a walk-in with that name,
 * so the client still gets their ticket. Anything else that adds customers past the limit,
 * or uses gift cards while they are off, throws PlanError.
 */
export function checkPlan(state: PosState, action: Action, plan: Plan): Action {
  if (!plan.giftCards && usesGiftCard(action)) throw new PlanError("Gift cards are turned off for this salon.");
  if (plan.customerLimit === null) return action;
  const before = state.customers.length;
  let after: number;
  try {
    after = reducer(state, action)?.customers.length ?? before;
  } catch {
    return action; // the store reports the bad action itself
  }
  if (after <= before || after <= plan.customerLimit) return action;
  if (action.type === "checkIn" && action.customer) {
    return { ...action, customer: null, walkInName: action.customer.name || action.walkInName };
  }
  throw new PlanError(`This salon has reached its limit of ${plan.customerLimit} customers.`);
}

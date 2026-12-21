import { percentOf } from "./money";
import type { Payment, Settings, TicketLine } from "./types";

export type CheckoutInput = {
  discountCents: number;
  pointsRedeemed: number;
  tips: Record<string, number>;
};

export type Totals = {
  subtotalCents: number;
  discountCents: number;
  pointsDiscountCents: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
};

export function subtotal(lines: TicketLine[]): number {
  return lines.reduce((sum, l) => sum + l.priceCents, 0);
}

/**
 * Discounts come off the service subtotal (never below zero), tax is charged on
 * what's left, and tips are added on top untaxed.
 */
export function computeTotals(
  lines: TicketLine[],
  input: CheckoutInput,
  settings: Pick<Settings, "taxRatePct" | "pointValueCents">,
): Totals {
  const subtotalCents = subtotal(lines);
  const discountCents = clamp(input.discountCents, 0, subtotalCents);
  const pointsDiscountCents = clamp(
    input.pointsRedeemed * settings.pointValueCents,
    0,
    subtotalCents - discountCents,
  );
  const taxable = subtotalCents - discountCents - pointsDiscountCents;
  const taxCents = percentOf(taxable, settings.taxRatePct);
  const tipCents = Object.values(input.tips).reduce((s, t) => s + Math.max(0, t), 0);
  return {
    subtotalCents,
    discountCents,
    pointsDiscountCents,
    taxCents,
    tipCents,
    totalCents: taxable + taxCents + tipCents,
  };
}

/** Service sales per technician, before discounts. */
export function salesByStaff(lines: TicketLine[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) {
    if (!l.staffId) continue;
    out[l.staffId] = (out[l.staffId] ?? 0) + l.priceCents;
  }
  return out;
}

export function paidSoFar(payments: Payment[]): number {
  return payments.reduce((s, p) => s + p.amountCents, 0);
}

/**
 * Applies a tender to the remaining balance. Cash may be over-tendered (change
 * is given back); card and gift card are capped at the balance.
 */
export function applyTender(
  remainingCents: number,
  method: Payment["method"],
  tenderedCents: number,
  giftCardCode?: string,
): Payment | null {
  if (tenderedCents <= 0 || remainingCents <= 0) return null;
  const amountCents = Math.min(tenderedCents, remainingCents);
  if (method === "cash") return { method, amountCents, tenderedCents };
  if (method === "giftcard") return { method, amountCents, giftCardCode };
  return { method, amountCents };
}

export function changeDue(payments: Payment[]): number {
  return payments.reduce(
    (s, p) => s + (p.method === "cash" && p.tenderedCents ? p.tenderedCents - p.amountCents : 0),
    0,
  );
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(n, min), max);
}

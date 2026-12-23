import { dayKey, percentOf } from "./money";
import { ratesOf } from "./payroll";
import { salesByStaff } from "./ticket";
import type { PaymentMethod, PosState, Ticket } from "./types";

export type StaffRow = {
  staffId: string;
  name: string;
  tickets: number;
  salesCents: number;
  tipsCents: number;
  commissionCents: number;
  payoutCents: number;
};

export type DailyReport = {
  day: string;
  paidTickets: Ticket[];
  voidCount: number;
  salesCents: number;
  discountCents: number;
  taxCents: number;
  tipsCents: number;
  totalCents: number;
  byMethod: Record<PaymentMethod, number>;
  giftCardSales: { count: number; amountCents: number; byMethod: Record<PaymentMethod, number> };
  cashInDrawerCents: number;
  staff: StaffRow[];
};

const emptyMethods = (): Record<PaymentMethod, number> => ({ cash: 0, card: 0, giftcard: 0 });

export function dailyReport(state: PosState, day: string): DailyReport {
  const paidTickets = state.tickets.filter((t) => t.status === "paid" && t.paidAt && dayKey(t.paidAt) === day);
  const voidCount = state.tickets.filter((t) => t.status === "void" && t.voidedAt && dayKey(t.voidedAt) === day).length;

  const byMethod = emptyMethods();
  const staffMap = new Map<string, StaffRow>();
  const row = (staffId: string): StaffRow => {
    let r = staffMap.get(staffId);
    if (!r) {
      const name = state.staff.find((s) => s.id === staffId)?.name ?? "Unknown";
      r = { staffId, name, tickets: 0, salesCents: 0, tipsCents: 0, commissionCents: 0, payoutCents: 0 };
      staffMap.set(staffId, r);
    }
    return r;
  };

  let salesCents = 0, discountCents = 0, taxCents = 0, tipsCents = 0, totalCents = 0;
  for (const t of paidTickets) {
    const sales = salesByStaff(t.lines);
    salesCents += Object.values(sales).reduce((a, b) => a + b, 0);
    discountCents += t.discountCents + t.pointsDiscountCents;
    taxCents += t.taxCents;
    totalCents += t.totalCents;
    for (const p of t.payments) byMethod[p.method] += p.amountCents;
    for (const [id, cents] of Object.entries(sales)) {
      const r = row(id);
      r.tickets += 1;
      r.salesCents += cents;
    }
    for (const [id, cents] of Object.entries(t.tips)) {
      row(id).tipsCents += cents;
      tipsCents += cents;
    }
  }
  for (const r of staffMap.values()) {
    const rates = ratesOf(state, r.staffId);
    r.commissionCents = rates.payType === "commission" ? percentOf(r.salesCents, rates.commissionPct) : 0;
    r.payoutCents = r.commissionCents + r.tipsCents;
  }

  const giftCardSales = { count: 0, amountCents: 0, byMethod: emptyMethods() };
  for (const card of state.giftCards) {
    for (const e of card.history) {
      if ((e.kind === "sold" || e.kind === "reload") && dayKey(e.at) === day) {
        giftCardSales.count += 1;
        giftCardSales.amountCents += e.deltaCents;
        if (e.method) giftCardSales.byMethod[e.method] += e.deltaCents;
      }
    }
  }

  return {
    day, paidTickets, voidCount, salesCents, discountCents, taxCents, tipsCents, totalCents, byMethod,
    giftCardSales,
    cashInDrawerCents: byMethod.cash + giftCardSales.byMethod.cash,
    staff: [...staffMap.values()].sort((a, b) => b.salesCents - a.salesCents),
  };
}

export function reportToCsv(r: DailyReport): string {
  const money = (c: number) => (c / 100).toFixed(2);
  const lines = [
    ["Ticket", "Paid at", "Customer", "Services", "Discount", "Tax", "Tips", "Total", "Payments"],
    ...r.paidTickets.map((t) => [
      String(t.number),
      new Date(t.paidAt!).toLocaleTimeString(),
      t.customerName,
      t.lines.map((l) => l.name).join("; "),
      money(t.discountCents + t.pointsDiscountCents),
      money(t.taxCents),
      money(Object.values(t.tips).reduce((a, b) => a + b, 0)),
      money(t.totalCents),
      t.payments.map((p) => `${p.method} ${money(p.amountCents)}`).join("; "),
    ]),
    [],
    ["Technician", "Tickets", "Sales", "Commission", "Tips", "Payout"],
    ...r.staff.map((s) => [s.name, String(s.tickets), money(s.salesCents), money(s.commissionCents), money(s.tipsCents), money(s.payoutCents)]),
  ];
  return lines.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

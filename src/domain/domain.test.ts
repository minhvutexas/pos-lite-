import { describe, expect, it } from "vitest";
import { parseMoney } from "./money";
import { reducer, validatePayment, type Action } from "./reducer";
import { dailyReport, reportToCsv } from "./report";
import { seedState } from "./seed";
import { applyTender, changeDue, computeTotals } from "./ticket";
import { turnCredit, turnOrder } from "./turns";
import type { PosState } from "./types";

const AT = "2026-10-17T15:00:00";
const run = (s: PosState, ...actions: Action[]) => actions.reduce(reducer, s);

function stateWithTicket() {
  return run(
    seedState(),
    { type: "clockIn", at: "2026-10-17T09:00:00", staffId: "t-anna" },
    { type: "clockIn", at: "2026-10-17T09:05:00", staffId: "t-kim" },
    {
      type: "checkIn", at: AT, ticketId: "T1",
      customer: { id: "C1", name: "Mai", phone: "713-555-0101" },
      serviceIds: ["s-gelmani", "s-polish"], lineIds: ["L1", "L2"],
    },
    { type: "updateLine", ticketId: "T1", lineId: "L1", staffId: "t-anna" },
    { type: "updateLine", ticketId: "T1", lineId: "L2", staffId: "t-kim" },
  );
}

describe("money", () => {
  it("parses dollar strings to cents", () => {
    expect(parseMoney("$12.50")).toBe(1250);
    expect(parseMoney("7")).toBe(700);
    expect(parseMoney("1.234")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
  });
});

describe("totals", () => {
  const lines = [{ id: "a", serviceId: "x", name: "x", priceCents: 4000, staffId: "s" }];
  it("applies discount, points, tax then untaxed tips", () => {
    const t = computeTotals(lines, { discountCents: 500, pointsRedeemed: 20, tips: { s: 700 } }, { taxRatePct: 8.25, pointValueCents: 5 });
    expect(t).toEqual({ subtotalCents: 4000, discountCents: 500, pointsDiscountCents: 100, taxCents: 281, tipCents: 700, totalCents: 4381 });
  });
  it("never discounts below zero", () => {
    const t = computeTotals(lines, { discountCents: 9999, pointsRedeemed: 50, tips: {} }, { taxRatePct: 0, pointValueCents: 5 });
    expect(t.totalCents).toBe(0);
    expect(t.pointsDiscountCents).toBe(0);
  });
  it("gives change for over-tendered cash only", () => {
    const cash = applyTender(1500, "cash", 2000)!;
    expect(cash.amountCents).toBe(1500);
    expect(changeDue([cash])).toBe(500);
    expect(applyTender(1500, "card", 2000)!.amountCents).toBe(1500);
  });
});

describe("turns", () => {
  it("orders by fewest turns, then earliest clock-in", () => {
    const order = turnOrder([
      { staffId: "b", clockInAt: "2026-10-17T09:05", turns: 1 },
      { staffId: "a", clockInAt: "2026-10-17T09:00", turns: 1 },
      { staffId: "c", clockInAt: "2026-10-17T09:10", turns: 0.5 },
    ]);
    expect(order.map((e) => e.staffId)).toEqual(["c", "a", "b"]);
  });
  it("counts small tickets as half a turn", () => {
    expect(turnCredit(1200, 2000)).toBe(0.5);
    expect(turnCredit(3500, 2000)).toBe(1);
  });
});

describe("checkout flow", () => {
  it("creates a customer and a numbered ticket on check-in", () => {
    const s = stateWithTicket();
    expect(s.customers).toHaveLength(1);
    expect(s.tickets[0]).toMatchObject({ number: 1, customerName: "Mai", status: "open" });
    expect(s.tickets[0].lines.map((l) => l.priceCents)).toEqual([3500, 1200]);
  });

  it("checks in a walk-in without creating a customer", () => {
    const s = reducer(seedState(), {
      type: "checkIn", at: AT, ticketId: "W1", customer: null, walkInName: "Jen", serviceIds: ["s-ped"], lineIds: ["L1"],
    });
    expect(s.customers).toHaveLength(0);
    expect(s.tickets[0]).toMatchObject({ customerId: null, customerName: "Jen" });

    const paid = run(s,
      { type: "updateLine", ticketId: "W1", lineId: "L1", staffId: "t-vy" },
      { type: "payTicket", at: AT, ticketId: "W1", checkout: { discountCents: 0, pointsRedeemed: 0, tips: {} }, payments: [{ method: "card", amountCents: 3000 }] },
    );
    expect(paid.tickets[0]).toMatchObject({ status: "paid", pointsEarned: 0 });
  });

  it("rejects payments that don't match the total", () => {
    const s = stateWithTicket();
    const checkout = { discountCents: 0, pointsRedeemed: 0, tips: {} };
    expect(validatePayment(s, "T1", checkout, [{ method: "card", amountCents: 100 }])).toMatch(/equal the total/);
    expect(reducer(s, { type: "payTicket", at: AT, ticketId: "T1", checkout, payments: [] })).toBe(s);
  });

  it("pays with a gift card + cash and updates customer, card and turns", () => {
    let s = run(stateWithTicket(), { type: "sellGiftCard", at: AT, code: "gc100", amountCents: 3000, method: "card", customerName: "Mai" });
    const checkout = { discountCents: 0, pointsRedeemed: 0, tips: { "t-anna": 700 } };
    const payments = [
      { method: "giftcard" as const, amountCents: 3000, giftCardCode: "GC100" },
      { method: "cash" as const, amountCents: 2400, tenderedCents: 3000 },
    ];
    expect(validatePayment(s, "T1", checkout, payments)).toBeNull();
    s = reducer(s, { type: "payTicket", at: AT, ticketId: "T1", checkout, payments });

    expect(s.tickets[0]).toMatchObject({ status: "paid", totalCents: 5400, pointsEarned: 47 });
    expect(s.giftCards[0].balanceCents).toBe(0);
    expect(s.customers[0]).toMatchObject({ visits: 1, points: 47, totalSpentCents: 5400 });
    expect(Object.fromEntries(s.turns.map((e) => [e.staffId, e.turns]))).toEqual({ "t-anna": 1, "t-kim": 0.5 });

    const r = dailyReport(s, "2026-10-17");
    expect(r).toMatchObject({ salesCents: 4700, tipsCents: 700, totalCents: 5400 });
    expect(r.byMethod).toEqual({ cash: 2400, card: 0, giftcard: 3000 });
    expect(r.giftCardSales.byMethod.card).toBe(3000);
    expect(r.staff.find((x) => x.staffId === "t-anna")).toMatchObject({ salesCents: 3500, commissionCents: 2100, payoutCents: 2800 });
    expect(reportToCsv(r)).toContain("Gel Manicure; Polish Change");

    // Voiding puts everything back
    s = reducer(s, { type: "voidTicket", at: AT, ticketId: "T1", reason: "test" });
    expect(s.giftCards[0].balanceCents).toBe(3000);
    expect(s.customers[0]).toMatchObject({ visits: 0, points: 0, totalSpentCents: 0 });
    expect(s.turns.every((e) => e.turns === 0)).toBe(true);
    expect(dailyReport(s, "2026-10-17")).toMatchObject({ totalCents: 0, voidCount: 1 });
  });

  it("refuses a gift card without enough balance", () => {
    const s = run(stateWithTicket(), { type: "sellGiftCard", at: AT, code: "GC5", amountCents: 500, method: "cash", customerName: "" });
    const checkout = { discountCents: 0, pointsRedeemed: 0, tips: {} };
    const payments = [{ method: "giftcard" as const, amountCents: 4700, giftCardCode: "GC5" }];
    expect(validatePayment(s, "T1", checkout, payments)).toMatch(/insufficient/);
  });

  it("starts a fresh turn list on a new day", () => {
    const s = run(stateWithTicket(), { type: "clockIn", at: "2026-10-18T09:00:00", staffId: "t-vy" });
    expect(s.turns.map((e) => e.staffId)).toEqual(["t-vy"]);
  });
});

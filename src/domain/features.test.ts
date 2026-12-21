import { describe, expect, it } from "vitest";
import { newId } from "./id";
import { formatBirthday, percentOf, validBirthday } from "./money";
import { charsPerLine, layoutLines, receiptDoc, testPageDoc } from "./printDoc";
import { findCustomerByPhone, findGiftCard, reducer, validatePayment, type Action } from "./reducer";
import { dailyReport, reportToCsv } from "./report";
import { normalizeState, demoState } from "./seed";
import { computeTotals } from "./ticket";
import type { PosState } from "./types";

const AT = "2026-10-17T15:00:00";
const run = (s: PosState, ...actions: Action[]) => actions.reduce(reducer, s);

function stateWithTicket() {
  return run(
    demoState(),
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

describe("check-in", () => {
  it("makes ids without crypto.randomUUID (missing on http://192.168.x.x)", () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 500 }, () => newId("T")));
      expect(ids.size).toBe(500);
      for (const id of ids) expect(id).toMatch(/^T-[0-9a-f]{8}$/);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: original, configurable: true });
    }
  });

  it("finds a returning customer by phone and keeps their points", () => {
    let s = stateWithTicket();
    s = reducer(s, { type: "upsertCustomer", customer: { ...s.customers[0], points: 80 } });
    const back = findCustomerByPhone(s, "(713) 555-0101");
    expect(back?.id).toBe("C1");
    s = reducer(s, {
      type: "checkIn", at: AT, ticketId: "T2", serviceIds: ["s-ped"], lineIds: ["L9"],
      customer: { id: back!.id, name: back!.name, phone: "7135550101" },
    });
    expect(s.customers).toHaveLength(1);
    expect(s.customers[0].points).toBe(80);
    expect(s.tickets.map((t) => t.number)).toEqual([1, 2]);
  });

  it("checks in with no services picked", () => {
    const s = reducer(demoState(), { type: "checkIn", at: AT, ticketId: "T1", customer: null, walkInName: "  ", serviceIds: [], lineIds: [] });
    expect(s.tickets[0]).toMatchObject({ customerName: "Walk-in", lines: [] });
  });

  it("formats and checks birthdays", () => {
    expect(formatBirthday("0724")).toBe("07-24");
    expect(formatBirthday("07-2")).toBe("07-2");
    expect(validBirthday("07-24")).toBe(true);
    expect(validBirthday("02-29")).toBe(true);
    expect(validBirthday("13-01")).toBe(false);
    expect(validBirthday("04-31")).toBe(false);
    expect(validBirthday("abcde")).toBe(false);
  });
});

describe("register", () => {
  it("edits a ticket: add, reprice, reassign, remove, delete", () => {
    let s = run(demoState(), { type: "newTicket", at: AT, ticketId: "T1" },
      { type: "addLine", ticketId: "T1", lineId: "L1", serviceId: "s-acfull", staffId: "t-anna" },
      { type: "addLine", ticketId: "T1", lineId: "L2", serviceId: "s-design", staffId: null },
      { type: "updateLine", ticketId: "T1", lineId: "L1", priceCents: 4500 },
      { type: "updateLine", ticketId: "T1", lineId: "L2", staffId: "t-kim" },
      { type: "setTicketCustomer", ticketId: "T1", customerId: null, customerName: "Walk-in" },
    );
    expect(s.tickets[0].lines.map((l) => [l.priceCents, l.staffId])).toEqual([[4500, "t-anna"], [500, "t-kim"]]);
    s = reducer(s, { type: "removeLine", ticketId: "T1", lineId: "L2" });
    expect(s.tickets[0].lines).toHaveLength(1);
    const unassigned = reducer(s, { type: "updateLine", ticketId: "T1", lineId: "L1", staffId: null });
    expect(validatePayment(unassigned, "T1", { discountCents: 0, pointsRedeemed: 0, tips: {} }, [])).toMatch(/technician/);
    s = reducer(s, { type: "deleteTicket", ticketId: "T1" });
    expect(s.tickets).toHaveLength(0);
  });

  it("clocks techs in and out and adjusts turns by half", () => {
    let s = run(demoState(), { type: "clockIn", at: AT, staffId: "t-anna" }, { type: "clockIn", at: AT, staffId: "t-anna" });
    expect(s.turns).toHaveLength(1);
    s = run(s, { type: "adjustTurn", staffId: "t-anna", delta: 0.5 }, { type: "adjustTurn", staffId: "t-anna", delta: -1 });
    expect(s.turns[0].turns).toBe(0);
    s = reducer(s, { type: "clockOut", staffId: "t-anna" });
    expect(s.turns).toHaveLength(0);
  });

  it("redeems points and a % discount at checkout", () => {
    let s = stateWithTicket();
    s = reducer(s, { type: "upsertCustomer", customer: { ...s.customers[0], points: 100 } });
    const checkout = { discountCents: percentOf(4700, 10), pointsRedeemed: 100, tips: {} };
    const t = computeTotals(s.tickets[0].lines, checkout, s.settings);
    expect(t).toMatchObject({ discountCents: 470, pointsDiscountCents: 500, totalCents: 3730 });
    s = reducer(s, { type: "payTicket", at: AT, ticketId: "T1", checkout, payments: [{ method: "card", amountCents: 3730 }] });
    expect(s.customers[0].points).toBe(37);
    expect(validatePayment(s, "T1", checkout, [])).toMatch(/not open/);
  });
});

describe("gift cards, settings, data", () => {
  it("sells, reloads and ignores zero amounts", () => {
    let s = run(demoState(),
      { type: "sellGiftCard", at: AT, code: "gcabc", amountCents: 2500, method: "cash", customerName: "Lan" },
      { type: "sellGiftCard", at: AT, code: "GCABC", amountCents: 1000, method: "card", customerName: "" },
    );
    expect(s.giftCards).toHaveLength(1);
    expect(findGiftCard(s, " gcabc ")).toMatchObject({ balanceCents: 3500, customerName: "Lan" });
    expect(s.giftCards[0].history.map((h) => h.kind)).toEqual(["sold", "reload"]);
    expect(reducer(s, { type: "sellGiftCard", at: AT, code: "X", amountCents: 0, method: "cash", customerName: "" })).toBe(s);
    s = reducer(s, { type: "sellGiftCard", at: AT, code: "GC2", amountCents: 500, method: "cash", customerName: "" });
    expect(dailyReport(s, "2026-10-17")).toMatchObject({ cashInDrawerCents: 3000, giftCardSales: { count: 3, amountCents: 4000 } });
  });

  it("adds and edits services and technicians", () => {
    let s = run(demoState(),
      { type: "upsertService", service: { id: "s-new", name: "Paraffin", category: "Add-ons", priceCents: 800, durationMin: 10 } },
      { type: "upsertStaff", staff: { id: "t-new", name: "Hoa", color: "#000", commissionPct: 50, active: true } },
    );
    s = reducer(s, { type: "upsertService", service: { ...s.services.at(-1)!, archived: true } });
    expect(s.services.find((x) => x.id === "s-new")?.archived).toBe(true);
    expect(s.staff.at(-1)?.name).toBe("Hoa");
    s = reducer(s, { type: "updateSettings", settings: { taxRatePct: 8.25 } });
    expect(s.settings.taxRatePct).toBe(8.25);
    expect(s.settings.salonName).toBe(demoState().settings.salonName);
  });

  it("upgrades data saved before the printer settings existed", () => {
    const old = demoState();
    const oldSettings: Partial<PosState["settings"]> = { ...old.settings };
    delete oldSettings.printer;
    const s = normalizeState({ ...old, settings: oldSettings as PosState["settings"] });
    expect(s.settings.printer).toEqual(demoState().settings.printer);
    expect(normalizeState({ tickets: [] })).toMatchObject({ services: [], staff: [] });
  });

  it("escapes commas and quotes in the CSV export", () => {
    const s = reducer(stateWithTicket(), { type: "setTicketCustomer", ticketId: "T1", customerId: null, customerName: 'Tran, "Kim"' });
    const paid = reducer(s, {
      type: "payTicket", at: AT, ticketId: "T1",
      checkout: { discountCents: 0, pointsRedeemed: 0, tips: {} }, payments: [{ method: "card", amountCents: 4700 }],
    });
    expect(reportToCsv(dailyReport(paid, "2026-10-17"))).toContain('"Tran, ""Kim"""');
  });
});

describe("receipt layout", () => {
  const paid = () =>
    reducer(stateWithTicket(), {
      type: "payTicket", at: AT, ticketId: "T1",
      checkout: { discountCents: 200, pointsRedeemed: 0, tips: { "t-anna": 500 } },
      payments: [{ method: "cash", amountCents: 5000, tenderedCents: 6000 }],
    });

  it("fits every line to the paper width", () => {
    const s = paid();
    for (const mm of [58, 80] as const) {
      for (const l of layoutLines(receiptDoc(s.tickets[0], s), charsPerLine(mm))) {
        expect(l.text.length).toBeLessThanOrEqual(charsPerLine(mm));
      }
    }
  });

  it("shows totals, payments and change", () => {
    const s = paid();
    const text = layoutLines(receiptDoc(s.tickets[0], s), 48).map((l) => l.text).join("\n");
    expect(text).toMatch(/Gel Manicure \(Anna\) +\$35\.00/);
    expect(text).toMatch(/Discount +-\$2\.00/);
    expect(text).toMatch(/TOTAL +\$50\.00/);
    expect(text).toMatch(/Cash +\$60\.00/);
    expect(text).toMatch(/Change +\$10\.00/);
  });

  it("wraps long names and builds a test page", () => {
    const lines = layoutLines([{ kind: "pair", left: "Deluxe Spa Pedicure With Hot Stones And Extra Massage", right: "$65.00" }], 32);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.at(-1)!.text.endsWith("$65.00")).toBe(true);
    const test = layoutLines(testPageDoc(demoState().settings), 48).map((l) => l.text).join("\n");
    expect(test).toContain("PRINTER TEST");
    expect(test).toContain("80mm, 48 chars");
  });
});

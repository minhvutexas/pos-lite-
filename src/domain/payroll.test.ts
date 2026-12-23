import { describe, expect, it } from "vitest";
import {
  overlappingShift, payrollReport, payrollToCsv, paySlipDoc, periodOf, shiftMinutes,
} from "./payroll";
import { reducer, type Action } from "./reducer";
import { dailyReport } from "./report";
import { demoState, normalizeState } from "./seed";
import { turnsToday } from "./turns";
import type { PayrollPayment, PosState } from "./types";

const run = (s: PosState, ...actions: Action[]) => actions.reduce(reducer, s);
const period = { start: "2026-12-21", end: "2027-01-03" };

/** Anna: 60% commission. Kim: $20/hour. Vy: front desk, $15/hour, no turns. */
function salon(): PosState {
  const s = demoState();
  return {
    ...s,
    staff: s.staff.filter((x) => ["t-anna", "t-kim", "t-vy"].includes(x.id)).map((x) =>
      x.id === "t-kim" ? { ...x, payType: "hourly" as const, hourlyCents: 2000 }
      : x.id === "t-vy" ? { ...x, payType: "hourly" as const, hourlyCents: 1500, noTurns: true } : x),
  };
}

function sale(s: PosState, id: string, at: string, staffId: string, priceCents: number, tip = 0): PosState {
  return run(s,
    { type: "newTicket", at, ticketId: id },
    { type: "addLine", ticketId: id, lineId: `${id}-L`, serviceId: "s-mani", staffId },
    { type: "updateLine", ticketId: id, lineId: `${id}-L`, priceCents },
    {
      type: "payTicket", at, ticketId: id, checkout: { discountCents: 0, pointsRedeemed: 0, tips: tip ? { [staffId]: tip } : {} },
      payments: [{ method: "cash", amountCents: priceCents + tip, tenderedCents: priceCents + tip }],
    });
}

const work = (day: string, from: string, to: string, staffId = "t-kim"): Action[] => [
  { type: "clockIn", at: `${day}T${from}:00`, staffId }, { type: "clockOut", at: `${day}T${to}:00`, staffId },
];
const row = (s: PosState, id: string, p = period) => payrollReport(s, p).rows.find((r) => r.staffId === id)!;

function pay(s: PosState, staffId: string, amountCents: number, extra: Partial<PayrollPayment> = {}, alreadyPaidCents = row(s, staffId).paidCents): PosState {
  return reducer(s, {
    type: "payStaff", alreadyPaidCents,
    payment: {
      id: `P${s.payrollPayments.length + 1}`, staffId, periodStart: period.start, paidAt: "2027-01-04T10:00:00", amountCents,
      method: "check", note: "", rates: row(s, staffId).rates, ...extra,
    },
  });
}

describe("pay periods", () => {
  it("runs every 14 days from the first day, forwards, backwards and across the year", () => {
    expect(periodOf("2026-12-21", "2026-12-21")).toEqual(period);
    expect(periodOf("2027-01-03", "2026-12-21")).toEqual(period);
    expect(periodOf("2027-01-04", "2026-12-21")).toEqual({ start: "2027-01-04", end: "2027-01-17" });
    expect(periodOf("2026-12-20", "2026-12-21")).toEqual({ start: "2026-12-07", end: "2026-12-20" });
    expect(periodOf("2026-12-25", "2027-03-01")).toEqual(period);
  });
});

describe("commission pay", () => {
  it("adds up commission and tips on both edge days, and leaves out other days and voids", () => {
    let s = salon();
    s = sale(s, "before", "2026-12-20T23:30:00", "t-anna", 9900);
    s = sale(s, "first", "2026-12-21T00:30:00", "t-anna", 5000, 1000);
    s = sale(s, "last", "2027-01-03T23:30:00", "t-anna", 3000, 500);
    s = sale(s, "after", "2027-01-04T00:10:00", "t-anna", 9900);
    s = sale(s, "void", "2026-12-22T12:00:00", "t-anna", 7000);
    s = reducer(s, { type: "voidTicket", at: "2026-12-22T13:00:00", ticketId: "void", reason: "x" });
    expect(row(s, "t-anna")).toMatchObject({ tickets: 2, salesCents: 8000, commissionCents: 4800, tipsCents: 1500, totalCents: 6300, owedCents: 6300 });
  });

  it("gives hourly techs their tips but no commission, also in the daily report", () => {
    const s = sale(salon(), "T", "2026-12-22T12:00:00", "t-kim", 5000, 800);
    expect(row(s, "t-kim")).toMatchObject({ commissionCents: 0, tipsCents: 800, totalCents: 800 });
    expect(dailyReport(s, "2026-12-22").staff[0]).toMatchObject({ commissionCents: 0, payoutCents: 800 });
  });
});

describe("hours", () => {
  it("records them from Clock in and Out", () => {
    const s = run(salon(), ...work("2026-12-22", "09:00", "17:30"));
    expect(s.shifts.map(shiftMinutes)).toEqual([510]);
    expect(row(s, "t-kim")).toMatchObject({ regularMinutes: 510, regularCents: 17000, totalCents: 17000 });
  });

  it("pays 1.5x after 40 hours in each week, not across the two weeks", () => {
    let s = salon();
    for (const d of ["21", "22", "23", "24", "26"]) s = run(s, ...work(`2026-12-${d}`, "09:00", "18:00")); // 45 h
    for (const d of ["28", "29", "30"]) s = run(s, ...work(`2026-12-${d}`, "09:00", "19:00")); // 30 h
    expect(row(s, "t-kim")).toMatchObject({ regularMinutes: 70 * 60, overtimeMinutes: 5 * 60, regularCents: 140000, overtimeCents: 15000 });
    s = reducer(s, { type: "updateSettings", settings: { payOvertime: false } });
    expect(row(s, "t-kim")).toMatchObject({ regularMinutes: 75 * 60, overtimeMinutes: 0, totalCents: 150000 });
  });

  it("leaves a forgotten clock-out open for the manager instead of guessing", () => {
    let s = run(salon(),
      { type: "clockIn", at: "2026-12-22T09:00:00", staffId: "t-kim" },
      { type: "clockIn", at: "2026-12-23T09:00:00", staffId: "t-kim" },
      { type: "clockOut", at: "2026-12-23T17:00:00", staffId: "t-kim" });
    expect(row(s, "t-kim")).toMatchObject({ openShifts: 1, regularMinutes: 480 });
    s = reducer(s, { type: "saveShift", shift: { ...s.shifts[0], outAt: "2026-12-22T17:00:00" } });
    expect(row(s, "t-kim")).toMatchObject({ openShifts: 0, regularMinutes: 960 });
    // Nobody pressed Out until the next morning: that is not a 24-hour day.
    const late = run(salon(), { type: "clockIn", at: "2026-12-22T09:00:00", staffId: "t-kim" }, { type: "clockOut", at: "2026-12-23T09:00:00", staffId: "t-kim" });
    expect(late.shifts[0].outAt).toBeUndefined();
  });

  it("counts people who were clocked in before the update, once", () => {
    const before: PosState = { ...salon(), turnDay: "2026-12-22", turns: [{ staffId: "t-kim", clockInAt: "2026-12-22T09:00:00", turns: 1 }] };
    const s = run(before, { type: "clockOut", at: "2026-12-22T17:00:00", staffId: "t-kim" }, { type: "clockOut", at: "2026-12-22T17:01:00", staffId: "t-kim" });
    expect(s.shifts.map(shiftMinutes)).toEqual([480]);
  });

  it("clocks the front desk in without a turn", () => {
    let s = run(salon(), { type: "clockIn", at: "2026-12-22T09:00:00", staffId: "t-vy" }, { type: "clockIn", at: "2026-12-22T09:01:00", staffId: "t-vy" });
    expect(s.turns).toEqual([]);
    expect(s.shifts).toHaveLength(1);
    s = reducer(s, { type: "clockOut", at: "2026-12-22T11:00:00", staffId: "t-vy" });
    expect(row(s, "t-vy").totalCents).toBe(3000);
  });

  it("starts an empty turn list on a new day, so everyone clocks in again", () => {
    const s = run(salon(), { type: "clockIn", at: "2026-12-22T09:00:00", staffId: "t-kim" });
    expect(turnsToday(s, Date.parse("2026-12-22T20:00:00"))).toHaveLength(1);
    expect(turnsToday(s, Date.parse("2026-12-23T08:00:00"))).toEqual([]);
  });

  it("finds hours that would be counted twice, and refuses a backwards shift", () => {
    const s = run(salon(), ...work("2026-12-22", "09:00", "17:00"));
    const other = (inAt: string, outAt: string) => ({ id: "H", staffId: "t-kim", inAt: `2026-12-22T${inAt}:00`, outAt: `2026-12-22T${outAt}:00` });
    expect(overlappingShift(s.shifts, other("16:00", "18:00"))).toBe(s.shifts[0]);
    expect(overlappingShift(s.shifts, other("17:00", "18:00"))).toBeUndefined();
    expect(reducer(s, { type: "saveShift", shift: other("18:00", "17:00") })).toBe(s);
  });

  it("does not bring a removed running shift back at clock-out", () => {
    let s = run(salon(), { type: "clockIn", at: "2026-12-22T09:00:00", staffId: "t-kim" });
    s = run(s, { type: "deleteShift", shiftId: s.shifts[0].id }, { type: "clockOut", at: "2026-12-22T17:00:00", staffId: "t-kim" });
    expect(s.shifts).toEqual([]);
  });
});

describe("marking people paid", () => {
  const sold = () => sale(salon(), "T", "2026-12-22T12:00:00", "t-anna", 10000); // $60 commission

  it("takes part cash, part check, and can be undone", () => {
    let s = pay(pay(sold(), "t-anna", 2000, { method: "cash" }), "t-anna", 4000);
    expect(row(s, "t-anna")).toMatchObject({ paidCents: 6000, owedCents: 0 });
    s = reducer(s, { type: "undoPayStaff", paymentId: "P1" });
    expect(row(s, "t-anna").owedCents).toBe(2000);
  });

  it("counts only the first of two devices paying at the same time", () => {
    const s = pay(pay(sold(), "t-anna", 6000), "t-anna", 6000, { id: "P9" }, 0);
    expect(s.payrollPayments).toHaveLength(1);
  });

  it("keeps the rate of a paid period after a raise, and shows later sales and voids", () => {
    let s = pay(sold(), "t-anna", 6000);
    s = reducer(s, { type: "upsertStaff", staff: { ...s.staff.find((x) => x.id === "t-anna")!, commissionPct: 70 } });
    expect(row(s, "t-anna").owedCents).toBe(0);
    s = sale(s, "T2", "2027-01-03T18:00:00", "t-anna", 1000);
    expect(row(s, "t-anna").owedCents).toBe(600);
    s = reducer(s, { type: "voidTicket", at: "2027-01-05T10:00:00", ticketId: "T", reason: "x" });
    expect(row(s, "t-anna").owedCents).toBe(-5400);
  });

  it("warns when the period start moved onto days already paid", () => {
    const s = pay(sold(), "t-anna", 6000);
    expect(row(s, "t-anna", { start: "2026-12-14", end: "2026-12-27" }).overlapping?.id).toBe("P1");
    expect(row(s, "t-anna", { start: "2027-01-04", end: "2027-01-17" }).overlapping).toBeUndefined();
  });

  it("still lists someone who left but worked in the period", () => {
    const s = reducer(sold(), { type: "upsertStaff", staff: { ...sold().staff[0], active: false } });
    expect(row(s, "t-anna").owedCents).toBe(6000);
    expect(row(s, "t-anna", { start: "2027-01-04", end: "2027-01-17" })).toBeUndefined();
  });
});

describe("pay slip and export", () => {
  it("shows hours, payments and what is left, in the language asked for", () => {
    const s = pay(run(salon(), ...work("2026-12-22", "09:00", "17:30")), "t-kim", 10000, { note: "#204" });
    const text = (lang: "en" | "vi") => JSON.stringify(paySlipDoc(row(s, "t-kim"), period, s, lang));
    expect(text("en")).toContain("8h 30m x $20.00");
    expect(text("en")).toContain("Check #204");
    expect(text("en")).toMatch(/Still owed","right":"\$70\.00/);
    expect(text("vi")).toContain("PHIẾU LƯƠNG");
    expect(payrollToCsv(payrollReport(s, period))).toContain("Kim,hourly,20.00,0,0.00,0.00,8.50,0.00,170.00,0.00,170.00,100.00,70.00,2027-01-04 check #204 100.00");
  });

  it("opens data saved before payroll existed", () => {
    const old = JSON.parse(JSON.stringify(demoState())) as Partial<PosState>;
    delete old.shifts;
    delete old.payrollPayments;
    delete (old.settings as Partial<PosState["settings"]>).payPeriodStart;
    const s = normalizeState(old);
    expect(payrollReport(s, periodOf("2026-12-23", s.settings.payPeriodStart)).rows).toHaveLength(5);
  });
});

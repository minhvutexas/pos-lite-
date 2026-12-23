import { localeOf, translate, type Lang, type Vars } from "../i18n/i18n";
import { dayKey, fmt, percentOf } from "./money";
import { header, type PrintDoc } from "./printDoc";
import { csvCell } from "./report";
import { salesByStaff } from "./ticket";
import type { PayRates, PayrollPayment, PosState, Shift } from "./types";

/**
 * Biweekly payroll. What each person earned is always worked out from the tickets and
 * hours; payments are subtracted from it. So a sale voided or added after payday shows
 * up as a balance instead of being lost. Taxes and deductions are not handled here.
 */

export const PERIOD_DAYS = 14;
const WEEK_MINUTES = 40 * 60;
/** Clocking out later than this after clocking in means somebody forgot to clock out before. */
const MAX_SHIFT_MS = 16 * 3_600_000;

// --- Pay periods (calendar days, "YYYY-MM-DD") ---------------------------------------------

const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

export function addDays(day: string, n: number): string {
  return new Date((dayNumber(day) + n) * 86_400_000).toISOString().slice(0, 10);
}

export type Period = { start: string; end: string }; // both days included

/** The two-week period that `day` falls in. `anchor` is the first day of any period. */
export function periodOf(day: string, anchor: string): Period {
  const into = (((dayNumber(day) - dayNumber(anchor)) % PERIOD_DAYS) + PERIOD_DAYS) % PERIOD_DAYS;
  const start = addDays(day, -into);
  return { start, end: addDays(start, PERIOD_DAYS - 1) };
}

// --- Clocking in and out -------------------------------------------------------------------

export function openShiftToday(shifts: Shift[], staffId: string, now: string | Date): Shift | undefined {
  return shifts.find((s) => s.staffId === staffId && !s.outAt && dayKey(s.inAt) === dayKey(now));
}

/** Shift ids come from the action, so every device makes the same one. */
const clockShift = (staffId: string, inAt: string): Shift => ({ id: `${staffId}@${inAt}`, staffId, inAt });

export function clockInShift(shifts: Shift[], staffId: string, at: string): Shift[] {
  return openShiftToday(shifts, staffId, at) ? shifts : [...shifts, clockShift(staffId, at)];
}

/**
 * Closes the running shift. One left open from an earlier day stays open: nobody knows when
 * that person left, so the manager fills it in. `turnInAt` covers people who were already
 * on the turn list when hours were first recorded.
 */
export function clockOutShift(shifts: Shift[], staffId: string, at: string, turnInAt?: string): Shift[] {
  const out = Date.parse(at);
  const running = (inAt: string) => out > Date.parse(inAt) && out - Date.parse(inAt) <= MAX_SHIFT_MS;
  const mine = shifts.filter((s) => s.staffId === staffId);
  const open = mine.filter((s) => !s.outAt && running(s.inAt)).sort((a, b) => Date.parse(b.inAt) - Date.parse(a.inAt))[0];
  if (open) return shifts.map((s) => (s === open ? { ...s, outAt: at } : s));
  if (turnInAt && running(turnInAt) && !mine.some((s) => Date.parse(s.outAt ?? s.inAt) >= Date.parse(turnInAt))) {
    return [...shifts, { ...clockShift(staffId, turnInAt), outAt: at }];
  }
  return shifts;
}

export function shiftMinutes(s: Shift): number {
  return s.outAt ? Math.max(0, Math.round((Date.parse(s.outAt) - Date.parse(s.inAt)) / 60_000)) : 0;
}

/** Another shift of the same person at the same time, which would count the hours twice. */
export function overlappingShift(shifts: Shift[], shift: Shift): Shift | undefined {
  const end = (s: Shift) => (s.outAt ? Date.parse(s.outAt) : Date.parse(s.inAt) + 1);
  return shifts.find((s) =>
    s.id !== shift.id && s.staffId === shift.staffId &&
    Date.parse(s.inAt) < end(shift) && Date.parse(shift.inAt) < end(s));
}

export function hoursText(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

// --- Pay -----------------------------------------------------------------------------------

export function ratesOf(state: PosState, staffId: string): PayRates {
  const s = state.staff.find((x) => x.id === staffId);
  return {
    payType: s?.payType ?? "commission",
    commissionPct: s?.commissionPct ?? 0,
    hourlyCents: s?.hourlyCents ?? 0,
    overtime: state.settings.payOvertime,
  };
}

const paymentsFor = (state: PosState, staffId: string, periodStart: string) =>
  state.payrollPayments.filter((p) => p.staffId === staffId && p.periodStart === periodStart);

const sumPaid = (payments: PayrollPayment[]) => payments.reduce((sum, p) => sum + p.amountCents, 0);

export function paidForPeriod(state: PosState, staffId: string, periodStart: string): number {
  return sumPaid(paymentsFor(state, staffId, periodStart));
}

export type PayrollRow = {
  staffId: string;
  name: string;
  rates: PayRates;
  tickets: number;
  salesCents: number;
  commissionCents: number;
  shifts: Shift[];
  regularMinutes: number;
  overtimeMinutes: number;
  regularCents: number;
  overtimeCents: number;
  tipsCents: number;
  totalCents: number;
  payments: PayrollPayment[];
  paidCents: number;
  /** Still to pay. Negative: paid too much, e.g. a sale was voided after payday. */
  owedCents: number;
  /** Hourly only: a shift without a clock-out, so the hours are not complete. */
  openShifts: number;
  /** A payment for different dates that share days with this period (the period start was changed). */
  overlapping: PayrollPayment | undefined;
};

export type PayrollReport = Period & { rows: PayrollRow[]; totals: Record<PayrollMoney, number> };
type PayrollMoney = "commissionCents" | "hourlyCents" | "tipsCents" | "totalCents" | "paidCents" | "owedCents";

export function payrollReport(state: PosState, period: Period): PayrollReport {
  const inPeriod = (iso: string) => {
    const day = dayKey(iso);
    return day >= period.start && day <= period.end;
  };
  const work = new Map<string, { tickets: number; salesCents: number; tipsCents: number }>();
  const add = (id: string, tickets: number, sales: number, tips: number) => {
    const w = work.get(id) ?? { tickets: 0, salesCents: 0, tipsCents: 0 };
    work.set(id, { tickets: w.tickets + tickets, salesCents: w.salesCents + sales, tipsCents: w.tipsCents + tips });
  };
  for (const t of state.tickets) {
    if (t.status !== "paid" || !t.paidAt || !inPeriod(t.paidAt)) continue;
    for (const [id, cents] of Object.entries(salesByStaff(t.lines))) add(id, 1, cents, 0);
    for (const [id, cents] of Object.entries(t.tips)) add(id, 0, 0, cents);
  }
  const shifts = state.shifts.filter((s) => inPeriod(s.inAt));

  // Everyone who works here now, plus anyone who left but worked or was paid in this period.
  const ids = new Set([
    ...state.staff.filter((s) => s.active).map((s) => s.id),
    ...work.keys(),
    ...shifts.map((s) => s.staffId),
    ...state.payrollPayments.filter((p) => p.periodStart === period.start).map((p) => p.staffId),
  ]);

  const rows = [...ids].map((staffId): PayrollRow => {
    const { tickets, salesCents, tipsCents } = work.get(staffId) ?? { tickets: 0, salesCents: 0, tipsCents: 0 };
    const mine = shifts.filter((s) => s.staffId === staffId).sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt));
    const payments = paymentsFor(state, staffId, period.start);
    const rates = payments.at(-1)?.rates ?? ratesOf(state, staffId);
    const hourly = rates.payType === "hourly";

    let minutes = 0, overtimeMinutes = 0;
    const weekTwo = addDays(period.start, 7);
    for (const second of [false, true]) {
      const week = mine.filter((s) => dayKey(s.inAt) >= weekTwo === second).reduce((sum, s) => sum + shiftMinutes(s), 0);
      minutes += week;
      if (hourly && rates.overtime) overtimeMinutes += Math.max(0, week - WEEK_MINUTES);
    }
    const regularMinutes = minutes - overtimeMinutes;
    const commissionCents = hourly ? 0 : percentOf(salesCents, rates.commissionPct);
    const regularCents = hourly ? Math.round((regularMinutes * rates.hourlyCents) / 60) : 0;
    const overtimeCents = hourly ? Math.round((overtimeMinutes * rates.hourlyCents * 1.5) / 60) : 0;
    const totalCents = commissionCents + regularCents + overtimeCents + tipsCents;
    const paidCents = sumPaid(payments);
    return {
      staffId, rates, tickets, salesCents, commissionCents, shifts: mine, regularMinutes, overtimeMinutes, regularCents,
      overtimeCents, tipsCents, totalCents, payments, paidCents,
      name: state.staff.find((s) => s.id === staffId)?.name ?? "Unknown",
      owedCents: totalCents - paidCents,
      openShifts: hourly ? mine.filter((s) => !s.outAt).length : 0,
      overlapping: state.payrollPayments.find((p) =>
        p.staffId === staffId && p.periodStart !== period.start &&
        Math.abs(dayNumber(p.periodStart) - dayNumber(period.start)) < PERIOD_DAYS),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const sum = (f: (r: PayrollRow) => number) => rows.reduce((total, r) => total + f(r), 0);
  return {
    ...period, rows,
    totals: {
      commissionCents: sum((r) => r.commissionCents),
      hourlyCents: sum((r) => r.regularCents + r.overtimeCents),
      tipsCents: sum((r) => r.tipsCents),
      totalCents: sum((r) => r.totalCents),
      paidCents: sum((r) => r.paidCents),
      owedCents: sum((r) => r.owedCents),
    },
  };
}

// --- Output --------------------------------------------------------------------------------

export function dayText(day: string, locale: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
}

export function paySlipDoc(r: PayrollRow, period: Period, state: Pick<PosState, "settings">, lang: Lang): PrintDoc {
  const st = (text: string, vars?: Vars) => translate(lang, text, vars);
  const loc = localeOf(lang);
  const doc: PrintDoc = [
    ...header(state.settings),
    { kind: "text", text: st("PAY SLIP"), align: "center", bold: true },
    { kind: "pair", left: st("Name"), right: r.name },
    { kind: "pair", left: st("From"), right: dayText(period.start, loc) },
    { kind: "pair", left: st("To"), right: dayText(period.end, loc) },
    { kind: "rule" },
  ];
  if (r.rates.payType === "hourly") {
    const rate = r.rates.hourlyCents;
    doc.push({ kind: "pair", left: `${hoursText(r.regularMinutes)} x ${fmt(rate)}`, right: fmt(r.regularCents) });
    if (r.overtimeMinutes > 0) {
      doc.push({ kind: "pair", left: `${st("Overtime")} ${hoursText(r.overtimeMinutes)} x ${fmt(rate)} x 1.5`, right: fmt(r.overtimeCents) });
    }
  } else {
    doc.push(
      { kind: "pair", left: `${st("Service sales")} (${st("{n} tickets", { n: r.tickets })})`, right: fmt(r.salesCents) },
      { kind: "pair", left: `${st("Commission")} ${r.rates.commissionPct}%`, right: fmt(r.commissionCents) },
    );
  }
  doc.push(
    { kind: "pair", left: st("Tips"), right: fmt(r.tipsCents) },
    { kind: "rule" },
    { kind: "pair", left: st("TOTAL"), right: fmt(r.totalCents), bold: true },
  );
  for (const p of r.payments) {
    const how = [st(METHOD_LABEL[p.method]), p.note].filter(Boolean).join(" ");
    doc.push({ kind: "pair", left: `${st("Paid")} ${new Date(p.paidAt).toLocaleDateString(loc)} ${how}`, right: fmt(p.amountCents) });
  }
  if (r.payments.length > 0) {
    doc.push({ kind: "pair", left: r.owedCents < 0 ? st("Overpaid") : st("Still owed"), right: fmt(Math.abs(r.owedCents)), bold: true });
  }
  doc.push({ kind: "rule" }, { kind: "text", text: st("Before taxes. No taxes or deductions taken out."), align: "center" });
  return doc;
}

export const METHOD_LABEL: Record<PayrollPayment["method"], string> = { cash: "Cash", check: "Check", other: "Other" };

export function payrollToCsv(r: PayrollReport): string {
  const money = (c: number) => (c / 100).toFixed(2);
  const hours = (m: number) => (m / 60).toFixed(2);
  const lines = [
    ["Pay period", r.start, r.end],
    [],
    ["Name", "Paid by", "Rate", "Tickets", "Sales", "Commission", "Regular hours", "Overtime hours", "Hourly pay", "Tips", "Total", "Paid", "Still owed", "Payments"],
    ...r.rows.map((x) => [
      x.name,
      x.rates.payType,
      x.rates.payType === "hourly" ? money(x.rates.hourlyCents) : `${x.rates.commissionPct}%`,
      String(x.tickets), money(x.salesCents), money(x.commissionCents), hours(x.regularMinutes), hours(x.overtimeMinutes),
      money(x.regularCents + x.overtimeCents), money(x.tipsCents), money(x.totalCents), money(x.paidCents), money(x.owedCents),
      x.payments.map((p) => [dayKey(p.paidAt), p.method, p.note, money(p.amountCents)].filter(Boolean).join(" ")).join("; "),
    ]),
  ];
  return lines.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

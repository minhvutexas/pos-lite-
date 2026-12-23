import { dayKey, normalizePhone } from "./money";
import { computeTotals, paidSoFar, salesByStaff, type CheckoutInput } from "./ticket";
import { pointsEarned as earnedPoints } from "./rewards";
import { clockInShift, clockOutShift, paidForPeriod } from "./payroll";
import { turnCredit } from "./turns";
import type {
  Customer, GiftCard, Payment, PaymentMethod, PayrollPayment, PosState, Service, Settings, Shift, Staff, Ticket,
} from "./types";

export type Action =
  | { type: "checkIn"; at: string; ticketId: string; customer: { id: string; name: string; phone: string; birthday?: string } | null; walkInName?: string; serviceIds: string[]; lineIds: string[] }
  | { type: "newTicket"; at: string; ticketId: string }
  | { type: "setTicketCustomer"; ticketId: string; customerId: string | null; customerName: string }
  | { type: "addLine"; ticketId: string; lineId: string; serviceId: string; staffId: string | null }
  | { type: "updateLine"; ticketId: string; lineId: string; priceCents?: number; staffId?: string | null }
  | { type: "removeLine"; ticketId: string; lineId: string }
  | { type: "deleteTicket"; ticketId: string }
  | { type: "payTicket"; at: string; ticketId: string; checkout: CheckoutInput; payments: Payment[] }
  | { type: "voidTicket"; at: string; ticketId: string; reason: string }
  | { type: "clockIn"; at: string; staffId: string }
  | { type: "clockOut"; at?: string; staffId: string } // no `at`: sent by a version without hours
  | { type: "adjustTurn"; staffId: string; delta: number }
  | { type: "saveShift"; shift: Shift }
  | { type: "deleteShift"; shiftId: string }
  | { type: "payStaff"; payment: PayrollPayment; alreadyPaidCents: number }
  | { type: "undoPayStaff"; paymentId: string }
  | { type: "sellGiftCard"; at: string; code: string; amountCents: number; method: PaymentMethod; customerName: string }
  | { type: "upsertCustomer"; customer: Customer }
  | { type: "upsertService"; service: Service }
  | { type: "upsertStaff"; staff: Staff }
  | { type: "updateSettings"; settings: Partial<Settings> }
  | { type: "replaceState"; state: PosState };

export function findCustomerByPhone(state: PosState, phone: string): Customer | undefined {
  const p = normalizePhone(phone);
  return p ? state.customers.find((c) => normalizePhone(c.phone) === p) : undefined;
}

export function findGiftCard(state: PosState, code: string): GiftCard | undefined {
  const c = code.trim().toUpperCase();
  return state.giftCards.find((g) => g.code === c);
}

/** Returns an error message, or null when the checkout can be completed. */
export function validatePayment(state: PosState, ticketId: string, checkout: CheckoutInput, payments: Payment[]): string | null {
  const ticket = state.tickets.find((t) => t.id === ticketId);
  if (!ticket || ticket.status !== "open") return "Ticket is not open.";
  if (ticket.lines.length === 0) return "Add at least one service.";
  if (ticket.lines.some((l) => !l.staffId)) return "Assign a technician to every service.";
  const customer = state.customers.find((c) => c.id === ticket.customerId);
  if (checkout.pointsRedeemed > 0 && state.settings.rewardsEnabled === false) return "Rewards are turned off.";
  if (checkout.pointsRedeemed > 0 && (!customer || customer.points < checkout.pointsRedeemed)) {
    return "Customer does not have enough points.";
  }
  const totals = computeTotals(ticket.lines, checkout, state.settings);
  if (paidSoFar(payments) !== totals.totalCents) return "Payments must equal the total.";
  const giftUse: Record<string, number> = {};
  for (const p of payments) {
    if (p.method !== "giftcard") continue;
    const card = p.giftCardCode ? findGiftCard(state, p.giftCardCode) : undefined;
    if (!card) return `Gift card ${p.giftCardCode ?? ""} not found.`;
    giftUse[card.code] = (giftUse[card.code] ?? 0) + p.amountCents;
    if (giftUse[card.code] > card.balanceCents) return `Gift card ${card.code} has insufficient balance.`;
  }
  return null;
}

function nextTicketNumber(state: PosState, at: string): number {
  const today = dayKey(at);
  const nums = state.tickets.filter((t) => dayKey(t.createdAt) === today).map((t) => t.number);
  return nums.length ? Math.max(...nums) + 1 : 1;
}

function blankTicket(state: PosState, id: string, at: string): Ticket {
  return {
    id, number: nextTicketNumber(state, at), customerId: null, customerName: "Walk-in",
    status: "open", lines: [], createdAt: at, discountCents: 0, pointsRedeemed: 0,
    pointsDiscountCents: 0, tips: {}, taxCents: 0, totalCents: 0, payments: [],
    pointsEarned: 0, turnCredits: {},
  };
}

function mapTicket(state: PosState, id: string, fn: (t: Ticket) => Ticket): PosState {
  return {
    ...state,
    tickets: state.tickets.map((t) => (t.id === id && t.status === "open" ? fn(t) : t)),
  };
}

function upsert<T>(list: T[], item: T, key: (x: T) => string): T[] {
  const k = key(item);
  return list.some((x) => key(x) === k) ? list.map((x) => (key(x) === k ? item : x)) : [...list, item];
}

/** The turn list belongs to one day; it starts empty on a new day. */
function turnsFor(state: PosState, at: string): Pick<PosState, "turnDay" | "turns"> {
  const today = dayKey(at);
  return state.turnDay === today ? { turnDay: today, turns: state.turns } : { turnDay: today, turns: [] };
}

export function reducer(state: PosState, action: Action): PosState {
  switch (action.type) {
    case "checkIn": {
      const input = action.customer;
      const existing = input && state.customers.find((c) => c.id === input.id);
      const customer: Customer | null = !input ? null : existing
        ? { ...existing, name: input.name || existing.name, birthday: input.birthday ?? existing.birthday }
        : { ...input, points: 0, visits: 0, totalSpentCents: 0, createdAt: action.at };
      const ticket = blankTicket(state, action.ticketId, action.at);
      ticket.customerId = customer?.id ?? null;
      ticket.customerName = customer?.name ?? (action.walkInName?.trim() || "Walk-in");
      ticket.lines = action.serviceIds.flatMap((sid, i) => {
        const svc = state.services.find((s) => s.id === sid);
        return svc ? [{ id: action.lineIds[i], serviceId: svc.id, name: svc.name, priceCents: svc.priceCents, staffId: null }] : [];
      });
      return {
        ...state,
        customers: customer ? upsert(state.customers, customer, (c) => c.id) : state.customers,
        tickets: [...state.tickets, ticket],
      };
    }
    case "newTicket":
      return { ...state, tickets: [...state.tickets, blankTicket(state, action.ticketId, action.at)] };
    case "setTicketCustomer":
      return mapTicket(state, action.ticketId, (t) => ({ ...t, customerId: action.customerId, customerName: action.customerName }));
    case "addLine": {
      const svc = state.services.find((s) => s.id === action.serviceId);
      if (!svc) return state;
      return mapTicket(state, action.ticketId, (t) => ({
        ...t,
        lines: [...t.lines, { id: action.lineId, serviceId: svc.id, name: svc.name, priceCents: svc.priceCents, staffId: action.staffId }],
      }));
    }
    case "updateLine":
      return mapTicket(state, action.ticketId, (t) => ({
        ...t,
        lines: t.lines.map((l) =>
          l.id !== action.lineId ? l : {
            ...l,
            priceCents: action.priceCents ?? l.priceCents,
            staffId: action.staffId !== undefined ? action.staffId : l.staffId,
          }),
      }));
    case "removeLine":
      return mapTicket(state, action.ticketId, (t) => ({ ...t, lines: t.lines.filter((l) => l.id !== action.lineId) }));
    case "deleteTicket":
      return { ...state, tickets: state.tickets.filter((t) => !(t.id === action.ticketId && t.status === "open")) };
    case "payTicket": {
      if (validatePayment(state, action.ticketId, action.checkout, action.payments)) return state;
      const ticket = state.tickets.find((t) => t.id === action.ticketId)!;
      const totals = computeTotals(ticket.lines, action.checkout, state.settings);
      const serviceNet = totals.subtotalCents - totals.discountCents - totals.pointsDiscountCents;
      const pointsEarned = ticket.customerId ? earnedPoints(state.settings, serviceNet) : 0;

      const turnCredits: Record<string, number> = {};
      for (const [staffId, sales] of Object.entries(salesByStaff(ticket.lines))) {
        turnCredits[staffId] = turnCredit(sales, state.settings.halfTurnBelowCents);
      }
      const { turnDay, turns } = turnsFor(state, action.at);

      const paid: Ticket = {
        ...ticket, status: "paid", paidAt: action.at,
        discountCents: totals.discountCents, pointsRedeemed: action.checkout.pointsRedeemed,
        pointsDiscountCents: totals.pointsDiscountCents,
        tips: Object.fromEntries(Object.entries(action.checkout.tips).filter(([, v]) => v > 0)),
        taxCents: totals.taxCents, totalCents: totals.totalCents, payments: action.payments,
        pointsEarned, turnCredits,
      };
      return {
        ...state,
        turnDay,
        turns: turns.map((e) => ({ ...e, turns: e.turns + (turnCredits[e.staffId] ?? 0) })),
        tickets: state.tickets.map((t) => (t.id === paid.id ? paid : t)),
        giftCards: applyGiftCardUse(state.giftCards, action.payments, "redeem", action.at, paid.id, -1),
        customers: state.customers.map((c) =>
          c.id !== ticket.customerId ? c : {
            ...c,
            visits: c.visits + 1,
            totalSpentCents: c.totalSpentCents + totals.totalCents,
            points: c.points - action.checkout.pointsRedeemed + pointsEarned,
          }),
      };
    }
    case "voidTicket": {
      const ticket = state.tickets.find((t) => t.id === action.ticketId);
      if (!ticket || ticket.status === "void") return state;
      const wasPaid = ticket.status === "paid";
      const voided: Ticket = { ...ticket, status: "void", voidedAt: action.at, voidReason: action.reason };
      if (!wasPaid) return { ...state, tickets: state.tickets.map((t) => (t.id === voided.id ? voided : t)) };
      const sameTurnDay = ticket.paidAt && dayKey(ticket.paidAt) === state.turnDay;
      return {
        ...state,
        tickets: state.tickets.map((t) => (t.id === voided.id ? voided : t)),
        turns: sameTurnDay
          ? state.turns.map((e) => ({ ...e, turns: Math.max(0, e.turns - (ticket.turnCredits[e.staffId] ?? 0)) }))
          : state.turns,
        giftCards: applyGiftCardUse(state.giftCards, ticket.payments, "refund", action.at, ticket.id, 1),
        customers: state.customers.map((c) =>
          c.id !== ticket.customerId ? c : {
            ...c,
            visits: Math.max(0, c.visits - 1),
            totalSpentCents: Math.max(0, c.totalSpentCents - ticket.totalCents),
            points: Math.max(0, c.points + ticket.pointsRedeemed - ticket.pointsEarned),
          }),
      };
    }
    case "clockIn": {
      if (state.staff.find((s) => s.id === action.staffId)?.noTurns) {
        return { ...state, shifts: clockInShift(state.shifts, action.staffId, action.at) };
      }
      const { turnDay, turns } = turnsFor(state, action.at);
      if (turns.some((e) => e.staffId === action.staffId)) return { ...state, turnDay, turns };
      return { ...state, turnDay, shifts: clockInShift(state.shifts, action.staffId, action.at), turns: [...turns, { staffId: action.staffId, clockInAt: action.at, turns: 0 }] };
    }
    case "clockOut":
      return {
        ...state,
        turns: state.turns.filter((e) => e.staffId !== action.staffId),
        shifts: action.at
          ? clockOutShift(state.shifts, action.staffId, action.at, state.turns.find((e) => e.staffId === action.staffId)?.clockInAt)
          : state.shifts,
      };
    case "saveShift": {
      const { inAt, outAt } = action.shift;
      if (outAt && !(Date.parse(outAt) > Date.parse(inAt))) return state;
      return { ...state, shifts: upsert(state.shifts, action.shift, (s) => s.id) };
    }
    case "deleteShift": {
      const shift = state.shifts.find((s) => s.id === action.shiftId);
      if (!shift) return state;
      return {
        ...state,
        shifts: state.shifts.filter((s) => s !== shift),
        // Removing a running shift also takes the person off the turn list, or clocking out would bring it back.
        turns: shift.outAt ? state.turns : state.turns.filter((e) => e.staffId !== shift.staffId),
      };
    }
    case "payStaff": {
      const p = action.payment;
      if (!(p.amountCents > 0) || state.payrollPayments.some((x) => x.id === p.id)) return state;
      // Two devices paying the same person at once: only the first one counts.
      if (paidForPeriod(state, p.staffId, p.periodStart) !== action.alreadyPaidCents) return state;
      return { ...state, payrollPayments: [...state.payrollPayments, p] };
    }
    case "undoPayStaff":
      return { ...state, payrollPayments: state.payrollPayments.filter((p) => p.id !== action.paymentId) };
    case "adjustTurn":
      return {
        ...state,
        turns: state.turns.map((e) => (e.staffId === action.staffId ? { ...e, turns: Math.max(0, e.turns + action.delta) } : e)),
      };
    case "sellGiftCard": {
      if (action.amountCents <= 0) return state;
      const code = action.code.trim().toUpperCase();
      const existing = state.giftCards.find((g) => g.code === code);
      const event = { at: action.at, deltaCents: action.amountCents, kind: existing ? "reload" : "sold", method: action.method } as const;
      const card: GiftCard = existing
        ? { ...existing, balanceCents: existing.balanceCents + action.amountCents, history: [...existing.history, event] }
        : { code, balanceCents: action.amountCents, customerName: action.customerName, createdAt: action.at, history: [event] };
      return { ...state, giftCards: upsert(state.giftCards, card, (g) => g.code) };
    }
    case "upsertCustomer":
      return { ...state, customers: upsert(state.customers, action.customer, (c) => c.id) };
    case "upsertService":
      return { ...state, services: upsert(state.services, action.service, (s) => s.id) };
    case "upsertStaff":
      return { ...state, staff: upsert(state.staff, action.staff, (s) => s.id) };
    case "updateSettings":
      return { ...state, settings: { ...state.settings, ...action.settings } };
    case "replaceState":
      return action.state;
  }
}

function applyGiftCardUse(
  cards: GiftCard[], payments: Payment[], kind: "redeem" | "refund", at: string, ticketId: string, sign: 1 | -1,
): GiftCard[] {
  const uses = payments.filter((p) => p.method === "giftcard" && p.giftCardCode);
  if (uses.length === 0) return cards;
  return cards.map((card) => {
    const mine = uses.filter((p) => p.giftCardCode!.toUpperCase() === card.code);
    if (mine.length === 0) return card;
    const amount = mine.reduce((s, p) => s + p.amountCents, 0);
    return {
      ...card,
      balanceCents: card.balanceCents + sign * amount,
      history: [...card.history, { at, deltaCents: sign * amount, kind, ticketId }],
    };
  });
}

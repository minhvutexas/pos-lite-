import { describe, expect, it } from "vitest";
import { reducer, validatePayment, type Action } from "./reducer";
import { daysUntilBirthday, matchesBirthday, pointsEarned } from "./rewards";
import { demoState, normalizeState } from "./seed";
import type { PosState } from "./types";

const AT = "2026-10-17T15:00:00";
const run = (s: PosState, ...actions: Action[]) => actions.reduce(reducer, s);

function ticketFor(settings: Partial<PosState["settings"]>) {
  return run(
    demoState(),
    { type: "updateSettings", settings },
    { type: "clockIn", at: "2026-10-17T09:00:00", staffId: "t-anna" },
    { type: "checkIn", at: AT, ticketId: "T1", customer: { id: "C1", name: "Mai", phone: "713-555-0101" }, serviceIds: ["s-gelmani"], lineIds: ["L1"] },
    { type: "updateLine", ticketId: "T1", lineId: "L1", staffId: "t-anna" },
  );
}
const pay = (s: PosState, pointsRedeemed = 0, amountCents = 3500) =>
  reducer(s, { type: "payTicket", at: AT, ticketId: "T1", checkout: { discountCents: 0, pointsRedeemed, tips: {} }, payments: [{ method: "card", amountCents }] });

describe("rewards settings", () => {
  it("earns points per visit plus points per dollar", () => {
    expect(pointsEarned({ rewardsEnabled: true, pointsPerVisit: 10, pointsPerDollar: 2 }, 3550)).toBe(81);
    const s = pay(ticketFor({ pointsPerVisit: 5, pointsPerDollar: 1 }));
    expect(s.customers[0].points).toBe(40);
    expect(s.tickets[0].pointsEarned).toBe(40);
  });

  it("earns and redeems nothing when rewards are off", () => {
    let s = ticketFor({ rewardsEnabled: false, pointsPerVisit: 5 });
    s = reducer(s, { type: "upsertCustomer", customer: { ...s.customers[0], points: 100 } });
    expect(validatePayment(s, "T1", { discountCents: 0, pointsRedeemed: 10, tips: {} }, [{ method: "card", amountCents: 3450 }])).toMatch(/turned off/);
    s = pay(s);
    expect(s.customers[0].points).toBe(100);
    expect(s.tickets[0].pointsEarned).toBe(0);
  });

  it("keeps rewards on, at 0 points per visit, for salons saved before the switch existed", () => {
    const old: Partial<PosState["settings"]> = { ...demoState().settings };
    delete old.rewardsEnabled;
    delete old.pointsPerVisit;
    expect(normalizeState({ settings: old as PosState["settings"] }).settings).toMatchObject({ rewardsEnabled: true, pointsPerVisit: 0 });
  });
});

describe("full turns", () => {
  it("adds and removes a whole turn, never below zero", () => {
    let s = run(demoState(), { type: "clockIn", at: AT, staffId: "t-anna" }, { type: "adjustTurn", staffId: "t-anna", delta: 1 }, { type: "adjustTurn", staffId: "t-anna", delta: 1 });
    expect(s.turns[0].turns).toBe(2);
    s = run(s, { type: "adjustTurn", staffId: "t-anna", delta: -1 }, { type: "adjustTurn", staffId: "t-anna", delta: -1 }, { type: "adjustTurn", staffId: "t-anna", delta: -1 });
    expect(s.turns[0].turns).toBe(0);
  });
});

describe("birthday filter", () => {
  const today = new Date(2026, 11, 28); // Dec 28
  it("matches a month", () => {
    expect(matchesBirthday("12-01", "12", today)).toBe(true);
    expect(matchesBirthday("11-30", "12", today)).toBe(false);
    expect(matchesBirthday(undefined, "12", today)).toBe(false);
    expect(matchesBirthday(undefined, "all", today)).toBe(true);
  });
  it("matches the next 7 / 30 days across the new year", () => {
    expect(matchesBirthday("12-28", "next7", today)).toBe(true);
    expect(matchesBirthday("01-03", "next7", today)).toBe(true);
    expect(matchesBirthday("01-04", "next7", today)).toBe(false);
    expect(matchesBirthday("12-27", "next30", today)).toBe(false);
    expect(matchesBirthday("01-26", "next30", today)).toBe(true);
    expect(daysUntilBirthday("01-01", today)).toBe(4);
  });
  it("counts Feb 29 birthdays on Feb 28 when there is no Feb 29", () => {
    expect(daysUntilBirthday("02-29", new Date(2027, 1, 27))).toBe(1);
    expect(daysUntilBirthday("02-29", new Date(2028, 1, 27))).toBe(2);
  });
});

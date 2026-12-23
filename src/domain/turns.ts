import { dayKey } from "./money";
import type { PosState, TurnEntry } from "./types";

/** Today's turn list. Yesterday's is over, so people clock in again (and get their hours). */
export function turnsToday(state: PosState, now: number): TurnEntry[] {
  return state.turnDay === dayKey(new Date(now)) ? state.turns : [];
}

/** Fewest turns goes first; ties go to whoever clocked in earliest. */
export function turnOrder(entries: TurnEntry[]): TurnEntry[] {
  return [...entries].sort(
    (a, b) => a.turns - b.turns || a.clockInAt.localeCompare(b.clockInAt),
  );
}

/** A small ticket (under the threshold) only counts as half a turn. */
export function turnCredit(salesCents: number, halfTurnBelowCents: number): number {
  if (salesCents <= 0) return 0;
  return salesCents < halfTurnBelowCents ? 0.5 : 1;
}

import type { Settings } from "./types";

/**
 * Points a paid visit earns: a flat amount per visit plus an amount per $1 of services
 * (after discounts and points used). Nothing when the salon turned rewards off.
 */
export function pointsEarned(
  settings: Pick<Settings, "rewardsEnabled" | "pointsPerVisit" | "pointsPerDollar">,
  serviceNetCents: number,
): number {
  if (settings.rewardsEnabled === false) return 0;
  const perDollar = Math.floor((Math.max(0, serviceNetCents) / 100) * settings.pointsPerDollar);
  return Math.max(0, Math.floor(settings.pointsPerVisit || 0) + perDollar);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "MM-DD" of a date, in local time. */
export function monthDay(d: Date): string {
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Which birthdays a customer list shows: every customer, only those with a birthday in
 * the next N days (today counts), or a month ("01"–"12").
 */
export type BirthdayFilter = "all" | "next7" | "next30" | string;

export function matchesBirthday(birthday: string | undefined, filter: BirthdayFilter, today: Date): boolean {
  if (filter === "all") return true;
  if (!birthday || !/^\d{2}-\d{2}$/.test(birthday)) return false;
  if (filter === "next7") return daysUntilBirthday(birthday, today) < 7;
  if (filter === "next30") return daysUntilBirthday(birthday, today) < 30;
  return birthday.slice(0, 2) === filter;
}

const isLeap = (y: number) => new Date(y, 1, 29).getMonth() === 1;

/**
 * Days from today to the next birthday (0 = today), for sorting a birthday list.
 * Feb 29 birthdays count as Feb 28 in years without a Feb 29.
 */
export function daysUntilBirthday(birthday: string | undefined, today: Date): number {
  if (!birthday || !/^\d{2}-\d{2}$/.test(birthday)) return Infinity;
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  for (let i = 0; i < 366; i++) {
    const md = monthDay(d);
    if (md === birthday || (birthday === "02-29" && md === "02-28" && !isLeap(d.getFullYear()))) return i;
    d.setDate(d.getDate() + 1);
  }
  return Infinity;
}

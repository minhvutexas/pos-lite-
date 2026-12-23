/** Sign-in, accounts and the owner and staff codes, all checked by the server (server/auth.ts). */

import type { Level } from "../domain/access";

export type Me = {
  username: string;
  staff: boolean;
  owner: boolean;
  /** The account whose password can set the owner code. */
  ownerAccount: string;
  ownerCodeSet: boolean;
};
export type Account = { username: string; createdAt: string; hasCode: boolean };

/** Sends the browser to the sign-in page, then back to where it was. */
export function goToSignIn(): never {
  const here = window.location.pathname + window.location.search + window.location.hash;
  window.location.assign(`/login?next=${encodeURIComponent(here)}`);
  throw new Error("Signed out. Sign in again.");
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? undefined : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 401) goToSignIn();
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `The server answered ${res.status}. Try again.`);
  return data as T;
}

export const getMe = () => call<Me>("/api/me");

/** Checks a code on the server, which then accepts this device's changes for that level. */
export const checkPin = (level: Level, pin: string) => call("/api/pin/check", { level, pin });
/** "owner" closes Payroll and Settings on this device; "staff" closes everything. */
export const lockDevice = (level: Level) => call("/api/pin/lock", { level });
export const setPin = (level: Level, pin: string) => call("/api/pin", { level, pin });
/** Picks the first owner code, or a new one when it was forgotten. */
export const setOwnerPin = (password: string, pin: string) => call("/api/pin/owner", { password, pin });
export const changeMyPassword = (current: string, password: string) => call("/api/me/password", { current, password });
export const listAccounts = () => call<Account[]>("/api/users");
export const addAccount = (username: string, password: string, pin: string) => call("/api/users", { username, password, pin });
/** Sets a person's own code; "" removes it. */
export const setAccountPin = (username: string, pin: string) => call("/api/users/pin", { username, pin });
export const resetPassword = (username: string, password: string) => call("/api/users/password", { username, password });
export const removeAccount = (username: string) => call("/api/users/remove", { username });

/** Signs out with a plain form post, so the server can clear the cookie and show the sign-in page. */
export function signOut() {
  const f = document.createElement("form");
  f.method = "post";
  f.action = "/logout";
  document.body.appendChild(f);
  f.submit();
}

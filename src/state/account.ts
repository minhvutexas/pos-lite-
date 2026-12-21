/** Sign-in, accounts and the manager PIN, all checked by the server (server/auth.ts). */

export type Me = { username: string; manager: boolean };
export type Account = { username: string; createdAt: string };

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

/** Checks the manager PIN on the server; manager screens then stay open on this device for 12 hours. */
export async function checkPin(pin: string): Promise<void> {
  await call("/api/pin/check", { pin });
}

export const setPin = (pin: string) => call("/api/pin", { pin });
export const changeMyPassword = (current: string, password: string) => call("/api/me/password", { current, password });
export const listAccounts = () => call<Account[]>("/api/users");
export const addAccount = (username: string, password: string) => call("/api/users", { username, password });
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

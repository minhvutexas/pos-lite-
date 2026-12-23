import type { PosState } from "../domain/types";
import { goToSignIn } from "./account";
import { LockedError, RejectedError, type ChangeEvent, type Op, type Snapshot, type Transport } from "./sync";

/** Like AbortSignal.timeout, which older tablets (Safari < 16) lack. */
function timeout(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json" },
    signal: timeout(8000),
  });
  if (res.status === 401) goToSignIn(); // signed out, or the session ended
  const body = await res.json().catch(() => null);
  if (res.status === 400) throw new RejectedError(body?.error ?? "Refused by the server.");
  if (res.status === 403 && body?.code === "staff_code") throw new LockedError(body.error);
  if (!res.ok) throw new Error(body?.error ?? `Server error ${res.status}`);
  return body as T;
}

/** Talks to the /api routes added by server/plugin.ts. */
export const httpTransport: Transport = {
  async hasServer() {
    const res = await fetch("/api/health", { signal: timeout(5000) });
    if (!res.ok) return false;
    const body = await res.json().catch(() => null);
    return body?.app === "pos-unijv";
  },
  getState: () => call<Snapshot>("/api/state"),
  async postAction(op: Op) {
    await call("/api/action", { method: "POST", body: JSON.stringify(op) });
  },
  async importState(opId: string, state: PosState) {
    const r = await call<{ imported: boolean }>("/api/import", { method: "POST", body: JSON.stringify({ opId, state }) });
    return r.imported;
  },
  subscribe(onEvent, onOpen, onError) {
    const es = new EventSource("/api/events");
    es.addEventListener("hello", onOpen);
    es.onmessage = (m) => onEvent(JSON.parse(m.data) as ChangeEvent);
    es.onerror = onError; // EventSource reconnects by itself, then sends "hello" again
    return () => es.close();
  },
};

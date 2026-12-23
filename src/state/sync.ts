import { newId } from "../domain/id";
import { reducer, type Action } from "../domain/reducer";
import { normalizeState, seedState } from "../domain/seed";
import type { PosState } from "../domain/types";

/** An action waiting for the server to confirm it. */
export type Op = { opId: string; action: Action };

export type ChangeEvent = { version: number; opId: string; action: Action };
export type Snapshot = { version: number; state: PosState; recentOps: string[]; fresh: boolean };

/** How the client talks to the server; tests swap in an in-memory one. */
export interface Transport {
  /** true when the POS server answers, false when the app is hosted as plain files. Throws when offline. */
  hasServer(): Promise<boolean>;
  getState(): Promise<Snapshot>;
  /** Throws RejectedError when the server refuses the action, LockedError when it needs the staff code, any other error when unreachable. */
  postAction(op: Op): Promise<void>;
  importState(opId: string, state: PosState): Promise<boolean>;
  /** Live updates. onOpen runs on every (re)connect. Returns an unsubscribe function. */
  subscribe(onEvent: (e: ChangeEvent) => void, onOpen: () => void, onError: () => void): () => void;
}

export class RejectedError extends Error {}
/** The server wants the staff code first. The change is kept and sent after unlock(). */
export class LockedError extends Error {}

export type SyncStatus = "local" | "connecting" | "online" | "offline";

export const LOCAL_KEY = "pos-unijv:v1"; // device-only data (no server, and data from before the server)
const CACHE_KEY = "pos-unijv:server-cache"; // last state confirmed by the server
const PENDING_KEY = "pos-unijv:pending"; // actions not yet confirmed by the server

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function read<T>(storage: Storage, key: string): T | null {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(storage: Storage, key: string, value: unknown) {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private mode: the server (or the backup file) still has the data.
  }
}

function hasData(s: PosState | null): boolean {
  return !!s && (s.tickets.length > 0 || s.customers.length > 0 || s.giftCards.length > 0);
}

/**
 * Keeps the POS state in step with the server.
 *
 * The screen shows the server's last confirmed state with this device's
 * unconfirmed actions applied on top, so taps take effect at once. When the
 * server is unreachable the actions wait (also across reloads) and are sent in
 * order when it is back. Without a server it falls back to device-only storage.
 */
export class SyncClient {
  status: SyncStatus;
  state: PosState;
  /** True when the server refused a change until someone enters the staff code. */
  locked = false;
  private confirmed: PosState;
  private version = 0;
  private pending: Op[];
  private sending = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: (() => void) | undefined;
  private listeners = new Set<() => void>();
  private transport: Transport;
  private storage: Storage;
  private retryMs: number;

  constructor(transport: Transport, storage: Storage, retryMs = 3000) {
    this.transport = transport;
    this.storage = storage;
    this.retryMs = retryMs;
    const cache = read<{ version: number; state: PosState }>(storage, CACHE_KEY);
    this.pending = read<Op[]>(storage, PENDING_KEY) ?? [];
    if (cache) {
      this.status = "connecting";
      this.version = cache.version;
      this.confirmed = normalizeState(cache.state);
    } else {
      this.status = "local";
      const local = read<PosState>(storage, LOCAL_KEY);
      this.confirmed = local ? normalizeState(local) : seedState();
    }
    this.state = this.view();
  }

  /** Finds out whether there is a server and connects to it. */
  async start(): Promise<void> {
    let server: boolean;
    try {
      server = await this.transport.hasServer();
    } catch {
      // Unreachable. With cached server data, keep working and retry; otherwise stay device-only.
      if (this.status === "connecting") {
        this.setStatus("offline");
        this.scheduleRetry(() => this.start());
      }
      return;
    }
    if (!server) {
      this.pending = [];
      this.setStatus("local");
      return;
    }
    if (this.status === "local") {
      // First time on this server: offer it the data this device already has.
      const local = read<PosState>(this.storage, LOCAL_KEY);
      const snap = await this.transport.getState().catch(() => null);
      if (snap?.fresh && hasData(local)) {
        await this.transport.importState(newId("import"), normalizeState(local!)).catch(() => false);
      }
      // Actions taken before the server answered were applied to device data; they don't carry over.
      this.pending = [];
    }
    this.setStatus("connecting");
    this.unsubscribe?.();
    this.unsubscribe = this.transport.subscribe(
      (e) => this.onEvent(e),
      () => void this.resync(),
      () => this.setStatus("offline"),
    );
    await this.resync();
  }

  stop() {
    this.unsubscribe?.();
    clearTimeout(this.retryTimer);
    clearTimeout(this.confirmTimer);
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  dispatch(action: Action) {
    if (this.status === "local") {
      this.confirmed = reducer(this.confirmed, action);
      write(this.storage, LOCAL_KEY, this.confirmed);
      this.changed();
      return;
    }
    this.pending.push({ opId: newId("op"), action });
    write(this.storage, PENDING_KEY, this.pending);
    this.changed();
    void this.flush();
  }

  /** The staff code was entered: send what was waiting for it. */
  unlock() {
    this.locked = false;
    for (const fn of this.listeners) fn();
    void this.flush();
  }

  /** Runs fn once everything done on this device has reached the server. Returns a cancel function. */
  whenSent(fn: () => void): () => void {
    if (this.pending.length === 0) {
      fn();
      return () => {};
    }
    const off = this.subscribe(() => {
      if (this.pending.length > 0) return;
      off();
      fn();
    });
    return off;
  }

  /** Replaces device-only state when another tab on this device changed it. */
  replaceLocal(state: PosState) {
    if (this.status !== "local") return;
    this.confirmed = normalizeState(state);
    this.changed();
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  private view(): PosState {
    return this.pending.reduce((s, op) => reducer(s, op.action), this.confirmed);
  }

  private changed() {
    this.state = this.view();
    for (const fn of this.listeners) fn();
  }

  private setStatus(s: SyncStatus) {
    if (this.status === s) return;
    this.status = s;
    for (const fn of this.listeners) fn();
  }

  /** Loads the server's full state, e.g. after connecting or missing an update. */
  private async resync() {
    try {
      const snap = await this.transport.getState();
      const done = new Set(snap.recentOps);
      this.pending = this.pending.filter((op) => !done.has(op.opId));
      write(this.storage, PENDING_KEY, this.pending);
      this.sent.clear(); // anything still pending did not reach the server; send it again
      this.version = snap.version;
      this.confirmed = normalizeState(snap.state);
      this.saveCache();
      this.setStatus("online");
      this.changed();
      void this.flush();
    } catch {
      this.setStatus("offline");
      this.scheduleRetry(() => this.resync());
    }
  }

  private onEvent(e: ChangeEvent) {
    if (e.version <= this.version) return; // already have it
    if (e.version !== this.version + 1) {
      void this.resync(); // missed something
      return;
    }
    this.version = e.version;
    this.confirmed = reducer(this.confirmed, e.action);
    this.pending = this.pending.filter((op) => op.opId !== e.opId);
    this.sent.delete(e.opId);
    write(this.storage, PENDING_KEY, this.pending);
    this.saveCache();
    this.changed();
  }

  /**
   * Sends waiting actions one at a time, in order. A sent action stays on
   * screen until its live update arrives; if that never comes, reload.
   */
  private async flush() {
    if (this.sending || this.status !== "online") return;
    this.sending = true;
    try {
      for (let op = this.nextUnsent(); op; op = this.nextUnsent()) {
        try {
          await this.transport.postAction(op);
          this.sent.add(op.opId);
        } catch (e) {
          if (e instanceof LockedError) {
            this.locked = true;
            for (const fn of this.listeners) fn();
            return;
          }
          if (!(e instanceof RejectedError)) {
            this.setStatus("offline");
            this.scheduleRetry(() => this.resync());
            return;
          }
          console.warn("[pos-unijv] Server refused an action:", op.action.type, e.message);
          const refused = op.opId;
          this.pending = this.pending.filter((p) => p.opId !== refused);
          write(this.storage, PENDING_KEY, this.pending);
          this.changed();
        }
      }
    } finally {
      this.sending = false;
    }
    clearTimeout(this.confirmTimer);
    if (this.pending.length > 0) {
      this.confirmTimer = setTimeout(() => {
        if (this.pending.some((op) => this.sent.has(op.opId))) void this.resync();
      }, this.retryMs * 2);
    }
  }

  private sent = new Set<string>();
  private confirmTimer: ReturnType<typeof setTimeout> | undefined;

  private nextUnsent(): Op | undefined {
    return this.pending.find((op) => !this.sent.has(op.opId));
  }

  private saveCache() {
    write(this.storage, CACHE_KEY, { version: this.version, state: this.confirmed });
  }

  private scheduleRetry(fn: () => void) {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(fn, this.retryMs);
  }
}

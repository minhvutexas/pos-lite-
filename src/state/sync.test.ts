// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BadActionError, SharedState } from "../../server/sharedState";
import type { Action } from "../domain/reducer";
import { demoState } from "../domain/seed";
import { LOCAL_KEY, LockedError, RejectedError, SyncClient, type ChangeEvent, type Transport } from "./sync";

const AT = "2026-10-17T15:00:00";
const checkIn = (ticketId: string, name = "Jen"): Action => ({
  type: "checkIn", at: AT, ticketId, customer: null, walkInName: name, serviceIds: ["s-ped"], lineIds: [`L-${ticketId}`],
});

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
}

/** Connects a client straight to a SharedState, with a switch to pull the network cable. */
function memoryTransport(server: SharedState | null) {
  const net = { up: true };
  const live = new Set<{ onEvent: (e: ChangeEvent) => void; onOpen: () => void; onError: () => void }>();
  const guard = () => { if (!net.up) throw new TypeError("Failed to fetch"); };
  const transport: Transport = {
    async hasServer() { guard(); return server !== null; },
    async getState() { guard(); return structuredClone(server!.snapshot()); },
    async postAction(op) {
      guard();
      try { server!.apply(op.opId, structuredClone(op.action)); } catch (e) {
        if (e instanceof BadActionError) throw new RejectedError(e.message);
        throw e;
      }
    },
    async importState(opId, state) { guard(); return server!.importInitial(opId, structuredClone(state)); },
    subscribe(onEvent, onOpen, onError) {
      const sub = { onEvent, onOpen, onError };
      live.add(sub);
      const off = server!.subscribe((e) => { if (net.up) queueMicrotask(() => onEvent(structuredClone(e))); });
      return () => { live.delete(sub); off(); };
    },
  };
  return {
    transport,
    unplug() { net.up = false; for (const s of live) s.onError(); },
    plugIn() { net.up = true; for (const s of live) s.onOpen(); },
  };
}

const settle = () => vi.advanceTimersByTimeAsync(50);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-sync-"));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the staff code", () => {
  it("keeps changes the server refused for lack of the code, and sends them after unlock", async () => {
    const server = new SharedState(dir);
    const { transport } = memoryTransport(server);
    const post = transport.postAction;
    let unlocked = false;
    transport.postAction = async (op) => { if (!unlocked) throw new LockedError("Enter the staff code first."); await post(op); };
    const register = new SyncClient(transport, new MemoryStorage());
    await register.start();
    register.dispatch({ type: "newTicket", at: AT, ticketId: "T1" });
    let sent = false;
    register.whenSent(() => { sent = true; });
    await settle();
    expect(register).toMatchObject({ locked: true, status: "online", pendingCount: 1 });
    expect(register.state.tickets).toHaveLength(1);
    expect(sent).toBe(false);

    unlocked = true;
    register.unlock();
    await settle();
    expect(register).toMatchObject({ locked: false, pendingCount: 0 });
    expect(server.snapshot().state.tickets).toHaveLength(1);
    expect(sent).toBe(true);
    register.stop();
  });
});

describe("devices sharing one server", () => {
  it("shows a kiosk check-in on the register", async () => {
    const server = new SharedState(dir);
    const kiosk = new SyncClient(memoryTransport(server).transport, new MemoryStorage());
    const register = new SyncClient(memoryTransport(server).transport, new MemoryStorage());
    await kiosk.start();
    await register.start();
    expect([kiosk.status, register.status]).toEqual(["online", "online"]);

    kiosk.dispatch(checkIn("T1", "Jenny"));
    expect(kiosk.state.tickets).toHaveLength(1); // shows at once on the kiosk
    await settle();
    expect(register.state.tickets.map((t) => t.customerName)).toEqual(["Jenny"]);
    expect(kiosk.pendingCount).toBe(0);
    expect(server.snapshot().state.tickets).toHaveLength(1);
  });

  it("numbers tickets in order when two devices check in at once", async () => {
    const server = new SharedState(dir);
    const a = new SyncClient(memoryTransport(server).transport, new MemoryStorage());
    const b = new SyncClient(memoryTransport(server).transport, new MemoryStorage());
    await a.start();
    await b.start();
    a.dispatch(checkIn("TA"));
    b.dispatch(checkIn("TB"));
    await settle();
    const numbers = (c: SyncClient) => c.state.tickets.map((t) => `${t.id}#${t.number}`);
    expect(numbers(a)).toEqual(numbers(b));
    expect(numbers(a).sort()).toEqual(["TA#1", "TB#2"]);
  });

  it("keeps working while the server is offline and catches up after", async () => {
    const server = new SharedState(dir);
    const kioskNet = memoryTransport(server);
    const kiosk = new SyncClient(kioskNet.transport, new MemoryStorage(), 1000);
    const register = new SyncClient(memoryTransport(server).transport, new MemoryStorage());
    await kiosk.start();
    await register.start();

    kioskNet.unplug();
    kiosk.dispatch(checkIn("T1"));
    kiosk.dispatch(checkIn("T2"));
    await settle();
    expect(kiosk.status).toBe("offline");
    expect(kiosk.pendingCount).toBe(2);
    expect(kiosk.state.tickets).toHaveLength(2);
    expect(register.state.tickets).toHaveLength(0);

    kioskNet.plugIn();
    await vi.advanceTimersByTimeAsync(1500);
    expect(kiosk.status).toBe("online");
    expect(kiosk.pendingCount).toBe(0);
    expect(register.state.tickets.map((t) => t.id)).toEqual(["T1", "T2"]);
    expect(server.snapshot().state.tickets).toHaveLength(2); // sent once each
  });

  it("keeps unsent changes across a reload", async () => {
    const server = new SharedState(dir);
    const storage = new MemoryStorage();
    const net1 = memoryTransport(server);
    const first = new SyncClient(net1.transport, storage);
    await first.start();
    net1.unplug();
    first.dispatch(checkIn("T1"));
    first.stop();

    // Page reloads while the server is still down, then it comes back.
    const net2 = memoryTransport(server);
    net2.unplug();
    const second = new SyncClient(net2.transport, storage, 1000);
    expect(second.state.tickets).toHaveLength(1); // from the device cache
    await second.start();
    expect(second.status).toBe("offline");
    net2.plugIn();
    await vi.advanceTimersByTimeAsync(1500);
    expect(second.status).toBe("online");
    expect(server.snapshot().state.tickets.map((t) => t.id)).toEqual(["T1"]);
  });

  it("moves a device's existing data to a brand-new server once", async () => {
    const server = new SharedState(dir);
    const storage = new MemoryStorage();
    const old = { ...demoState(), customers: [{ id: "C1", name: "Mai", phone: "7135550101", points: 40, visits: 2, totalSpentCents: 9000, createdAt: AT }] };
    storage.setItem(LOCAL_KEY, JSON.stringify(old));
    const pc = new SyncClient(memoryTransport(server).transport, storage);
    await pc.start();
    expect(pc.state.customers.map((c) => c.name)).toEqual(["Mai"]);

    const otherStorage = new MemoryStorage();
    otherStorage.setItem(LOCAL_KEY, JSON.stringify(demoState()));
    const tablet = new SyncClient(memoryTransport(server).transport, otherStorage);
    await tablet.start();
    expect(tablet.state.customers.map((c) => c.name)).toEqual(["Mai"]);
  });

  it("drops an action the server refuses", async () => {
    const server = new SharedState(dir);
    const c = new SyncClient(memoryTransport(server).transport, new MemoryStorage());
    await c.start();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    c.dispatch({ type: "bogus" } as never);
    await settle();
    expect(c.pendingCount).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("without a server", () => {
  it("saves on the device, as before", async () => {
    const storage = new MemoryStorage();
    const c = new SyncClient(memoryTransport(null).transport, storage);
    await c.start();
    expect(c.status).toBe("local");
    c.dispatch(checkIn("T1"));
    expect(c.state.tickets).toHaveLength(1);
    expect(JSON.parse(storage.getItem(LOCAL_KEY)!).tickets).toHaveLength(1);
  });
});

import { useEffect, useSyncExternalStore } from "react";
import type { Level } from "../domain/access";
import { checkPin, getMe, lockDevice, setOwnerPin, type Me } from "./account";
import { client, useStore } from "./store";

/**
 * What is open on this device. The staff code opens the everyday screens and is remembered by the
 * server for 12 hours. The owner code opens Payroll and Settings only while someone is on them:
 * leaving, reloading or 10 quiet minutes closes them, because the front desk is shared.
 */
type Locks = {
  staff: boolean;
  owner: boolean;
  /** What the server says about this device; null until it answers (or always, without a server). */
  me: Me | null;
  /** False until we know whether this device is still unlocked, so the keypad doesn't flash. */
  known: boolean;
};

const OWNER_IDLE_MS = 10 * 60_000;

let locks: Locks = { staff: false, owner: false, me: null, known: false };
const listeners = new Set<() => void>();
function set(change: Partial<Locks>) {
  locks = { ...locks, ...change };
  for (const fn of listeners) fn();
}

// The server refused a change until the staff code is entered (a page left open overnight).
client.subscribe(() => {
  if (client.locked && locks.staff) set({ staff: false, owner: false });
});

let cancelLock = () => {};

export function useLocks(): Locks {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => locks);
}

/** Checks a code and throws when it is wrong. Without a server the codes are in this device's settings. */
export async function checkCode(level: Level, pin: string): Promise<void> {
  if (client.status === "local") {
    const { managerPin, staffPin } = client.state.settings;
    if (pin !== managerPin && !(level === "staff" && pin === (staffPin || managerPin))) throw new Error("Wrong code.");
    return;
  }
  await checkPin(level, pin);
}

function opened(level: Level) {
  cancelLock();
  set(level === "owner" ? { staff: true, owner: true } : { staff: true });
  client.unlock();
}

export async function unlock(level: Level, pin: string): Promise<void> {
  await checkCode(level, pin);
  opened(level);
}

export async function chooseOwnerCode(password: string, pin: string): Promise<void> {
  await setOwnerPin(password, pin);
  if (locks.me) set({ me: { ...locks.me, ownerCodeSet: true } });
  opened("owner");
}

/** Closes the owner screens, or with "staff" the whole app, on this device. */
export function lock(level: Level) {
  set(level === "staff" ? { staff: false, owner: false } : { owner: false });
  if (client.status === "local") return;
  // Saved changes may still be on their way; the server would refuse them once locked.
  cancelLock();
  cancelLock = client.whenSent(() => void lockDevice(level).catch(() => {}));
}

/** Keeps `locks` in step with the server and closes the owner screens when nobody is using them. */
export function useLockWatch(onOwnerScreen: boolean) {
  const { status } = useStore();
  const { owner } = useLocks();

  useEffect(() => {
    if (status === "local") return set({ known: true });
    if (status === "connecting") return;
    const refresh = (first: boolean) => getMe().then(
      (me) => set({ me, known: true, staff: first ? me.staff : locks.staff && me.staff, owner: locks.owner && me.owner }),
      () => set({ known: true }),
    );
    void refresh(!locks.known);
    // The code may have been changed on another device.
    const onVisible = () => document.visibilityState === "visible" && void refresh(false);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [status]);

  useEffect(() => {
    if (owner && !onOwnerScreen) lock("owner");
  }, [owner, onOwnerScreen]);

  useEffect(() => {
    if (!owner) return;
    let timer: ReturnType<typeof setTimeout>;
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => lock("owner"), OWNER_IDLE_MS);
    };
    restart();
    const events = ["pointerdown", "keydown", "wheel", "touchmove"] as const;
    for (const e of events) window.addEventListener(e, restart, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, restart);
    };
  }, [owner]);
}

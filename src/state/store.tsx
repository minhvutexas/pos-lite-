import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Action } from "../domain/reducer";
import type { PosState } from "../domain/types";
import { httpTransport } from "./httpTransport";
import { LOCAL_KEY, SyncClient, type SyncStatus } from "./sync";

type Store = { state: PosState; dispatch: (a: Action) => void; status: SyncStatus; pendingCount: number };
const StoreContext = createContext<Store | null>(null);

export const client = new SyncClient(httpTransport, localStorage);
const started = client.start();

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  // Snapshot of everything the screen needs, rebuilt when the client changes.
  const snap = useSyncExternalStore(
    (fn) => client.subscribe(fn),
    () => client.state,
  );
  const status = useSyncExternalStore((fn) => client.subscribe(fn), () => client.status);
  const pendingCount = useSyncExternalStore((fn) => client.subscribe(fn), () => client.pendingCount);

  // Wait briefly for the server so the first screen shows the shared data.
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 3000);
    void started.finally(() => setReady(true));
    return () => clearTimeout(t);
  }, []);

  // Without a server, keep several tabs on this device (e.g. register + kiosk) in sync.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOCAL_KEY && e.newValue) client.replaceLocal(JSON.parse(e.newValue) as PosState);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  if (!ready) return <div className="empty big">Connecting…</div>;
  return (
    <StoreContext.Provider value={{ state: snap, dispatch: (a) => client.dispatch(a), status, pendingCount }}>
      {children}
    </StoreContext.Provider>
  );
}

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error("useStore must be used inside StoreProvider");
  return s;
}

export { newId } from "../domain/id";
export const nowIso = () => new Date().toISOString();

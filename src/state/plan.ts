import { useEffect, useSyncExternalStore } from "react";
import { NO_LIMITS, type Plan } from "../domain/plan";
import { useStore } from "./store";

/**
 * The salon's plan from the server (GET /api/plan): gift cards on or off, and how many
 * customers it can keep. Without the POS server there are no limits.
 * Read again when the page comes back into view, so a change on /admin shows up soon.
 */
let current: Plan | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load(): Promise<void> {
  loading ??= fetch("/api/plan", { headers: { "Content-Type": "application/json" } })
    .then((res) => (res.ok ? (res.json() as Promise<Plan>) : null))
    .then((plan) => {
      if (plan && typeof plan.giftCards === "boolean") {
        current = plan;
        for (const fn of listeners) fn();
      }
    })
    .catch(() => {})
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** null until the server answers; NO_LIMITS when the app runs without the POS server. */
export function usePlan(): Plan | null {
  const { status } = useStore();
  const plan = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
  useEffect(() => {
    if (status === "local") return;
    void load();
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [status]);
  return status === "local" ? NO_LIMITS : plan;
}

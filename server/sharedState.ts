import fs from "node:fs";
import path from "node:path";
import { dayKey } from "../src/domain/money";
import { reducer, type Action } from "../src/domain/reducer";
import { normalizeState, seedState } from "../src/domain/seed";
import type { PosState } from "../src/domain/types";

/** One change, as broadcast to every connected device. */
export type ChangeEvent = { version: number; opId: string; action: Action };

export type Snapshot = { version: number; state: PosState; recentOps: string[]; fresh: boolean };

type Stored = { version: number; state: PosState; recentOps: string[] };

const KEEP_OPS = 1000;
const KEEP_BACKUP_DAYS = 30;

export class BadActionError extends Error {}

/**
 * The salon's data, kept on the server so every device sees the same tickets.
 *
 * Devices send actions, not whole states. Each action already carries its ids
 * and timestamps, so applying the same actions in the same order gives every
 * device the same state. Op ids make a retried request harmless.
 */
export class SharedState {
  readonly file: string;
  readonly backupDir: string;
  private data: Stored;
  private isFresh: boolean;
  private listeners = new Set<(e: ChangeEvent) => void>();
  /** The manager PIN found in data saved before the PIN moved to auth.json (see Auth). */
  readonly legacyPin: string | undefined;

  constructor(dir: string) {
    this.file = path.join(dir, "pos-state.json");
    this.backupDir = path.join(dir, "backups");
    fs.mkdirSync(this.backupDir, { recursive: true });
    if (fs.existsSync(this.file)) {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Stored;
      this.legacyPin = raw.state?.settings?.managerPin || undefined;
      this.data = { version: raw.version ?? 0, state: withoutPin(normalizeState(raw.state)), recentOps: raw.recentOps ?? [] };
      this.isFresh = false;
      // Take the PIN out of the shared data file right away; it now lives (hashed) in auth.json.
      if (this.legacyPin) this.save();
    } else {
      this.data = { version: 0, state: withoutPin(seedState()), recentOps: [] };
      this.isFresh = true;
    }
  }

  snapshot(): Snapshot {
    return { version: this.data.version, state: this.data.state, recentOps: this.data.recentOps.slice(-200), fresh: this.isFresh };
  }

  subscribe(fn: (e: ChangeEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  apply(opId: string, action: Action): { version: number; duplicate: boolean } {
    if (typeof opId !== "string" || !opId) throw new BadActionError("Missing op id.");
    if (this.data.recentOps.includes(opId)) return { version: this.data.version, duplicate: true };
    action = withoutPinInAction(action);
    let next: PosState | undefined;
    try {
      next = reducer(this.data.state, action);
    } catch (e) {
      throw new BadActionError(`Bad action: ${(e as Error).message}`);
    }
    if (!next) throw new BadActionError(`Unknown action "${String((action as { type?: unknown })?.type)}".`);
    if (action.type === "replaceState") next = withoutPin(normalizeState(next));
    this.commit(next, opId, action);
    return { version: this.data.version, duplicate: false };
  }

  /** Takes a device's existing data, but only before anything is saved on the server. */
  importInitial(opId: string, state: PosState): boolean {
    if (!this.isFresh) return false;
    this.apply(opId, { type: "replaceState", state: normalizeState(state ?? {}) });
    return true;
  }

  private commit(state: PosState, opId: string, action: Action) {
    this.data = {
      version: this.data.version + 1,
      state,
      recentOps: [...this.data.recentOps, opId].slice(-KEEP_OPS),
    };
    this.isFresh = false;
    this.save();
    const event = { version: this.data.version, opId, action };
    for (const fn of this.listeners) fn(event);
  }

  private save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
    this.dailyBackup();
  }

  /** Keeps one copy per day for a month, in case something goes wrong. */
  private dailyBackup() {
    const today = path.join(this.backupDir, `pos-state-${dayKey(new Date())}.json`);
    try {
      fs.copyFileSync(this.file, today);
      const cutoff = Date.now() - KEEP_BACKUP_DAYS * 86_400_000;
      for (const f of fs.readdirSync(this.backupDir)) {
        const full = path.join(this.backupDir, f);
        if (f.startsWith("pos-state-") && fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full);
      }
    } catch {
      // A failed backup copy must not stop the salon from working.
    }
  }
}

/**
 * The owner and staff codes are checked on the server (server/auth.ts), so they are never kept in the
 * shared data, sent to devices in /api/state, or broadcast in live updates.
 */
function withoutPin(state: PosState): PosState {
  return { ...state, settings: { ...state.settings, managerPin: "", staffPin: "" } };
}

function withoutPinInAction(action: Action): Action {
  if (action?.type === "updateSettings" && action.settings && ("managerPin" in action.settings || "staffPin" in action.settings)) {
    const settings = { ...action.settings };
    delete settings.managerPin;
    delete settings.staffPin;
    return { ...action, settings };
  }
  if (action?.type === "replaceState" && action.state) {
    return { ...action, state: { ...action.state, settings: { ...action.state.settings, managerPin: "", staffPin: "" } } };
  }
  return action;
}

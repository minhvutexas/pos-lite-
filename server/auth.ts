import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Level } from "../src/domain/access";

/**
 * Accounts, sign-in sessions and the owner and staff codes, kept on the server in
 * POS_DATA_DIR/auth.json. Passwords and codes are stored as scrypt hashes;
 * session tokens are stored as SHA-256 hashes, so the file alone can't be used
 * to sign in.
 */

export class AuthError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** `pinHash`: this person's own code, if the owner gave them one. It opens what the staff code opens. */
type User = { username: string; hash: string; createdAt: string; pinHash?: string };
type Session = { id: string; username: string; createdAt: number; lastSeen: number; staffUntil: number; ownerUntil: number;
  /** Whose own code opened this device; empty for the shared staff code or the owner code. */
  unlockedBy?: string;
};
/**
 * `pinHash` is the staff code. It was the single manager PIN before there were two codes, so staff
 * who knew that PIN keep the everyday screens but not Payroll and Settings.
 * `ownerPinHash` is empty until the owner picks an owner code.
 */
type Stored = { users: User[]; pinHash: string; ownerPinHash: string; sessions: Session[] };

export type PublicSession = { username: string; staff: boolean; owner: boolean };

export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 86_400_000;
/** A device stays unlocked this long after the code was entered or, for the staff code, last needed. */
const UNLOCK_MS = 12 * 3_600_000;
/** Using the staff screens pushes the end back, written to disk at most this often. */
const RENEW_MS = 3_600_000;
/** lastSeen is written to disk at most this often, to avoid a write on every request. */
const TOUCH_MS = 6 * 3_600_000;
export const MIN_PASSWORD = 8;
export const USERNAME = /^[a-z0-9._-]{2,32}$/;
export const PIN = /^\d{4,8}$/;

function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(secret, salt, 32);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

function checkSecret(secret: string, stored: string): boolean {
  const [kind, salt, key] = stored.split("$");
  if (kind !== "scrypt" || !salt || !key) return false;
  const want = Buffer.from(key, "base64");
  const got = crypto.scryptSync(secret, Buffer.from(salt, "base64"), want.length);
  return crypto.timingSafeEqual(want, got);
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Counts failures per key and refuses once there are too many in the window. */
export class Limiter {
  private hits = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }
  blocked(key: string, now = Date.now()): boolean {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list.length >= this.max;
  }
  fail(key: string, now = Date.now()) {
    this.hits.set(key, [...(this.hits.get(key) ?? []), now]);
  }
  clear(key: string) {
    this.hits.delete(key);
  }
}

export class Auth {
  readonly file: string;
  readonly dir: string;
  private data: Stored;
  // GUESS: limits picked to stop password/PIN guessing without locking out a busy salon.
  private loginByUser = new Limiter(10, 15 * 60_000);
  private loginByIp = new Limiter(50, 15 * 60_000);
  private staffPinTries = new Limiter(5, 10 * 60_000);
  /** Per account, not per session: signing in again must not give staff more guesses. */
  private ownerPinTries = new Limiter(10, 10 * 60_000);

  /**
   * @param legacyPin the PIN found in the old shared data, moved here the first time.
   */
  constructor(dir: string, legacyPin?: string) {
    this.dir = dir;
    this.file = path.join(dir, "auth.json");
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(this.file)) {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<Stored>;
      // Devices signed in before there was a staff code keep working today, then ask for it.
      const sessions = (raw.sessions ?? []).map((s) => ({ ...s, staffUntil: s.staffUntil ?? Date.now() + UNLOCK_MS, ownerUntil: s.ownerUntil ?? 0 }));
      this.data = { users: raw.users ?? [], pinHash: raw.pinHash ?? "", ownerPinHash: raw.ownerPinHash ?? "", sessions };
    } else {
      this.data = { users: [], pinHash: "", ownerPinHash: "", sessions: [] };
    }
    if (!this.data.pinHash) {
      this.data.pinHash = hashSecret(legacyPin && PIN.test(legacyPin) ? legacyPin : "1234");
      this.save();
    }
  }

  hasUsers() {
    return this.data.users.length > 0;
  }

  /**
   * Makes sure someone can sign in. Uses POS_ADMIN_USER / POS_ADMIN_PASSWORD if set,
   * otherwise creates "admin" with a random password and returns it so it can be shown once.
   */
  ensureFirstUser(env: NodeJS.ProcessEnv = process.env): { username: string; password: string; generated: boolean } | null {
    if (this.hasUsers()) return null;
    const username = (env.POS_ADMIN_USER || "admin").trim().toLowerCase();
    const generated = !env.POS_ADMIN_PASSWORD;
    const password = env.POS_ADMIN_PASSWORD || crypto.randomBytes(9).toString("base64url");
    this.addUser(username, password);
    return { username, password, generated };
  }

  listUsers(): { username: string; createdAt: string; hasCode: boolean }[] {
    return this.data.users.map(({ username, createdAt, pinHash }) => ({ username, createdAt, hasCode: !!pinHash }));
  }

  addUser(username: string, password: string, pin = "") {
    const name = String(username ?? "").trim().toLowerCase();
    if (!USERNAME.test(name)) throw new AuthError("Username: 2–32 letters, numbers, dots, dashes or underscores.");
    if (this.data.users.some((u) => u.username === name)) throw new AuthError(`"${name}" already exists.`);
    checkPasswordRules(password);
    if (pin) this.checkNewCode(pin, name);
    this.data.users.push({ username: name, hash: hashSecret(password), createdAt: new Date().toISOString(), ...(pin && { pinHash: hashSecret(pin) }) });
    this.save();
  }

  setPassword(username: string, password: string) {
    const u = this.data.users.find((x) => x.username === username);
    if (!u) throw new AuthError("No such account.", 404);
    checkPasswordRules(password);
    u.hash = hashSecret(password);
    this.save();
  }

  removeUser(username: string) {
    if (!this.data.users.some((u) => u.username === username)) throw new AuthError("No such account.", 404);
    if (this.data.users.length === 1) throw new AuthError("You can't remove the last account.");
    this.data.users = this.data.users.filter((u) => u.username !== username);
    this.lockOpenedBy(username);
    this.endSessionsOf(username);
  }

  /** Signs out every device of this account, except the session `keep` (the one asking). */
  endSessionsOf(username: string, keepToken?: string) {
    const keep = keepToken ? sha256(keepToken) : "";
    this.data.sessions = this.data.sessions.filter((s) => s.username !== username || s.id === keep);
    this.save();
  }

  /** Checks a password, with limits on wrong tries per account and per address. Throws if wrong. */
  verifyPassword(username: string, password: string, ip: string, now = Date.now()): string {
    const name = String(username ?? "").trim().toLowerCase();
    if (this.loginByUser.blocked(name, now) || this.loginByIp.blocked(ip, now)) {
      throw new AuthError("Too many wrong tries. Wait 15 minutes, then try again.", 429);
    }
    const user = this.data.users.find((u) => u.username === name);
    // Hash even for an unknown name, so the answer takes the same time.
    const ok = checkSecret(String(password ?? ""), user?.hash ?? DUMMY_HASH) && !!user;
    if (!ok) {
      this.loginByUser.fail(name, now);
      this.loginByIp.fail(ip, now);
      throw new AuthError("Wrong username or password.", 401);
    }
    this.loginByUser.clear(name);
    return name;
  }

  /** Checks the password and returns a new session token, or throws. */
  login(username: string, password: string, ip: string, now = Date.now()): string {
    const name = this.verifyPassword(username, password, ip, now);
    const token = crypto.randomBytes(32).toString("base64url");
    this.data.sessions = this.data.sessions.filter((s) => now - s.lastSeen < SESSION_MS);
    this.data.sessions.push({ id: sha256(token), username: name, createdAt: now, lastSeen: now, staffUntil: 0, ownerUntil: 0 });
    this.save();
    return token;
  }

  logout(token: string) {
    const id = sha256(token);
    this.data.sessions = this.data.sessions.filter((s) => s.id !== id);
    this.save();
  }

  private find(token: string | undefined, now: number): Session | undefined {
    if (!token) return undefined;
    const id = sha256(token);
    const s = this.data.sessions.find((x) => x.id === id);
    if (!s || now - s.lastSeen >= SESSION_MS) return undefined;
    // The account may have been removed since.
    if (!this.data.users.some((u) => u.username === s.username)) return undefined;
    return s;
  }

  /** The signed-in account for this token, or null. Keeps the session alive while it is used. */
  check(token: string | undefined, now = Date.now()): PublicSession | null {
    const s = this.find(token, now);
    if (!s) return null;
    if (now - s.lastSeen > TOUCH_MS) {
      s.lastSeen = now;
      this.save();
    }
    return { username: s.username, staff: s.staffUntil > now, owner: s.ownerUntil > now };
  }

  /** The salon owner's account: the first one made (at sign-up, or on the server's first start). */
  ownerAccount(): string {
    return this.data.users[0]?.username ?? "";
  }

  hasOwnerPin(): boolean {
    return !!this.data.ownerPinHash;
  }

  /** Checks a code; when right, unlocks this device. The owner code also opens what the staff code opens. */
  unlock(token: string, level: Level, pin: string, now = Date.now()) {
    const s = this.find(token, now);
    if (!s) throw new AuthError("Sign in again.", 401);
    if (level === "owner" && !this.hasOwnerPin()) throw new AuthError("Choose an owner code first.", 403);
    if (this.staffPinTries.blocked(s.id, now) || (level === "owner" && this.ownerPinTries.blocked(s.username, now))) {
      throw new AuthError("Too many wrong codes. Wait 10 minutes.", 429);
    }
    const code = String(pin ?? "");
    // The staff prompt takes the owner code too, except while owner guesses are blocked.
    const isOwner = this.hasOwnerPin() && !this.ownerPinTries.blocked(s.username, now) && checkSecret(code, this.data.ownerPinHash);
    const person = !isOwner && level === "staff" ? this.data.users.find((u) => u.pinHash && checkSecret(code, u.pinHash)) : undefined;
    if (!isOwner && !person && !(level === "staff" && checkSecret(code, this.data.pinHash))) {
      this.staffPinTries.fail(s.id, now);
      this.ownerPinTries.fail(s.username, now);
      throw new AuthError("Wrong code.", 403);
    }
    this.staffPinTries.clear(s.id);
    // Only the owner code clears owner guesses, or staff could reset the count with their own code.
    if (isOwner) this.ownerPinTries.clear(s.username);
    s.staffUntil = now + UNLOCK_MS;
    if (level === "owner") s.ownerUntil = now + UNLOCK_MS;
    s.unlockedBy = person?.username ?? "";
    this.save();
  }

  /** Locks this device again: only the owner screens, or everything. */
  lock(token: string, level: Level, now = Date.now()) {
    const s = this.find(token, now);
    if (!s) return;
    s.ownerUntil = 0;
    if (level === "staff") s.staffUntil = 0;
    this.save();
  }

  /** Keeps a device that is in use unlocked, so the code is asked for after a break and not mid-sale. */
  renewStaff(token: string, now = Date.now()) {
    const s = this.find(token, now);
    if (!s || s.staffUntil <= now || s.staffUntil - now > UNLOCK_MS - RENEW_MS) return;
    s.staffUntil = now + UNLOCK_MS;
    this.save();
  }

  /** Every code must be different, so a code says who entered it. `except`: whose code is being replaced. */
  private checkNewCode(code: string, except: string) {
    if (!PIN.test(code)) throw new AuthError("The code must be 4–8 digits.");
    if (this.data.users.some((u) => u.username !== except && u.pinHash && checkSecret(code, u.pinHash))) {
      throw new AuthError("Someone already uses that code. Pick another one.");
    }
    if (checkSecret(code, this.data.pinHash) || checkSecret(code, this.data.ownerPinHash)) {
      throw new AuthError("That is already the owner code or the staff code. Pick another one.");
    }
  }

  private lockOpenedBy(username: string, keepToken?: string) {
    const keep = keepToken ? sha256(keepToken) : "";
    for (const s of this.data.sessions) {
      if (s.unlockedBy === username && s.id !== keep) s.staffUntil = s.ownerUntil = 0;
    }
  }

  /** Gives a person their own code, changes it, or with "" takes it away. Devices opened with the old one lock. */
  setUserPin(username: string, pin: string, keepToken?: string) {
    const u = this.data.users.find((x) => x.username === username);
    if (!u) throw new AuthError("No such account.", 404);
    const code = String(pin ?? "");
    if (code) {
      this.checkNewCode(code, username);
      u.pinHash = hashSecret(code);
    } else delete u.pinHash;
    this.lockOpenedBy(username, keepToken);
    this.save();
  }

  /** Changes the owner code or the shared staff code. Other devices opened with the old one lock. */
  setPin(level: Level, pin: string, keepToken?: string) {
    const code = String(pin ?? "");
    if (!PIN.test(code)) throw new AuthError("The code must be 4–8 digits.");
    const other = level === "owner" ? this.data.pinHash : this.data.ownerPinHash;
    if (other && checkSecret(code, other)) throw new AuthError("The owner code and the staff code must be different.");
    if (this.data.users.some((u) => u.pinHash && checkSecret(code, u.pinHash))) {
      throw new AuthError("Someone already uses that code. Pick another one.");
    }
    if (level === "owner") this.data.ownerPinHash = hashSecret(code);
    else this.data.pinHash = hashSecret(code);
    const keep = keepToken ? sha256(keepToken) : "";
    for (const s of this.data.sessions) {
      if (s.id === keep) continue;
      s.ownerUntil = 0;
      if (level === "staff" && !s.unlockedBy) s.staffUntil = 0;
    }
    this.save();
  }

  /** Picks the first owner code, or replaces a forgotten one, with the password of the owner's account. */
  setOwnerPinWithPassword(token: string, password: string, pin: string, ip: string, now = Date.now()) {
    const s = this.find(token, now);
    if (!s) throw new AuthError("Sign in again.", 401);
    try {
      this.verifyPassword(this.ownerAccount(), password, ip, now);
    } catch (e) {
      if (e instanceof AuthError && e.status === 401) throw new AuthError("That password is wrong.", 403);
      throw e;
    }
    this.setPin("owner", pin, token);
    this.ownerPinTries.clear(s.username);
    s.staffUntil = now + UNLOCK_MS;
    s.ownerUntil = now + UNLOCK_MS;
    this.save();
  }

  private save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

function checkPasswordRules(password: string) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) {
    throw new AuthError(`Passwords need at least ${MIN_PASSWORD} characters.`);
  }
}

const DUMMY_HASH = hashSecret(crypto.randomBytes(8).toString("hex"));

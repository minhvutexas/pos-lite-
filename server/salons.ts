import fs from "node:fs";
import path from "node:path";
import { Auth, AuthError, MIN_PASSWORD, PIN, USERNAME } from "./auth";
import { SharedState } from "./sharedState";
import { CUSTOMER_LIMITS, FREE_CUSTOMER_LIMIT, type Plan } from "../src/domain/plan";

/**
 * Every salon that signed up, kept in POS_DATA_DIR/salons.json.
 *
 * Each salon has its own folder (salons/<salon id>/) with its own data file, backups,
 * accounts and codes, so one salon can never see another's customers or sales.
 * A new salon starts as "pending" and can sign in only after the site owner approves it
 * on the /admin page.
 */

export type SalonStatus = "pending" | "active" | "suspended" | "rejected";

export type SalonRecord = {
  id: string;
  name: string;
  ownerName: string;
  email: string;
  phone: string;
  /** The first account, made at sign-up. */
  username: string;
  status: SalonStatus;
  createdAt: string;
  decidedAt?: string;
  /** Folder of this salon's data, relative to the data folder. "." for a salon from before sign-ups. */
  dir: string;
  /** Gift cards stay off until the site owner turns them on at /admin. */
  giftCards?: boolean;
  /** Most customers the salon can keep. Unset: the free plan's 100. */
  customerLimit?: number;
};

/** The salon's plan, from its record. */
export function planOf(record: Pick<SalonRecord, "giftCards" | "customerLimit">): Omit<Plan, "contact"> {
  return { giftCards: record.giftCards === true, customerLimit: record.customerLimit ?? FREE_CUSTOMER_LIMIT };
}

export type SignUp = {
  salonName: string;
  ownerName: string;
  email: string;
  phone?: string;
  username: string;
  password: string;
  /** Owner code: opens Payroll and Settings. */
  pin: string;
  /** Staff code: opens the other screens. */
  staffPin: string;
};

export type OpenSalon = { record: SalonRecord; store: SharedState; auth: Auth };

/** Salon IDs given at sign-up: 00001, 00002, … in order, up to 99999. */
export const SALON_NUMBER = /^\d{5}$/;
export const MAX_SALON_NUMBER = 99_999;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** GUESS: enough for real salons, small enough that sign-up spam can't fill the disk before you notice. */
export const MAX_PENDING = 50;

const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export class Salons {
  readonly root: string;
  readonly file: string;
  private records: SalonRecord[];
  private opened = new Map<string, OpenSalon>();

  constructor(root: string) {
    this.root = root;
    this.file = path.join(root, "salons.json");
    fs.mkdirSync(root, { recursive: true });
    this.records = fs.existsSync(this.file) ? ((JSON.parse(fs.readFileSync(this.file, "utf8")) as { salons?: SalonRecord[] }).salons ?? []) : [];
  }

  /**
   * Data saved before sign-ups existed (one salon, straight in the data folder) becomes the salon
   * `id`, already approved, so the salon keeps working and signs in with that salon ID.
   */
  adoptSingleSalon(id: string): SalonRecord | null {
    if (this.records.some((r) => r.dir === ".")) return null;
    const hasData = ["pos-state.json", "auth.json"].some((f) => fs.existsSync(path.join(this.root, f)));
    if (!hasData) return null;
    const salonId = this.get(id) ? `${id}-1` : id;
    const store = new SharedState(this.root);
    const auth = new Auth(this.root, store.legacyPin);
    const record: SalonRecord = {
      id: salonId,
      name: store.snapshot().state.settings.salonName || salonId,
      ownerName: "",
      email: "",
      phone: store.snapshot().state.settings.phone || "",
      username: auth.listUsers()[0]?.username ?? "",
      status: "active",
      createdAt: new Date().toISOString(),
      dir: ".",
    };
    this.records.push(record);
    this.save();
    this.opened.set(salonId, { record, store, auth });
    return record;
  }

  list(): SalonRecord[] {
    return [...this.records];
  }

  get(id: string | undefined): SalonRecord | undefined {
    const key = String(id ?? "").trim().toLowerCase();
    return this.records.find((r) => r.id === key);
  }

  pendingCount() {
    return this.records.filter((r) => r.status === "pending").length;
  }

  /** The salon's data and accounts, loaded on first use. */
  open(id: string): OpenSalon {
    const record = this.get(id);
    if (!record) throw new AuthError("No such salon.", 404);
    let s = this.opened.get(record.id);
    if (!s) {
      const dir = path.join(this.root, record.dir);
      const store = new SharedState(dir);
      s = { record, store, auth: new Auth(dir, store.legacyPin) };
      this.opened.set(record.id, s);
    }
    return s;
  }

  /** Checks a sign-up and makes the salon's folder, first account and codes. It starts pending. */
  signUp(input: SignUp): SalonRecord {
    const salonName = clean(input.salonName, 80);
    const ownerName = clean(input.ownerName, 80);
    const email = clean(input.email, 120).toLowerCase();
    const phone = clean(input.phone, 30);
    const username = clean(input.username, 40).toLowerCase();
    const password = String(input.password ?? "");
    const pin = String(input.pin ?? "").trim();
    const staffPin = String(input.staffPin ?? "").trim();

    if (!salonName) throw new AuthError("Enter your salon's name.");
    if (!ownerName) throw new AuthError("Enter your name.");
    if (!EMAIL.test(email)) throw new AuthError("Enter an email address we can reach you at.");
    if (!USERNAME.test(username)) throw new AuthError("Username: 2–32 lowercase letters, numbers, dots, dashes or underscores.");
    if (password.length < MIN_PASSWORD) throw new AuthError(`The password needs at least ${MIN_PASSWORD} characters.`);
    if (!PIN.test(pin)) throw new AuthError("The owner code must be 4–8 digits.");
    if (!PIN.test(staffPin)) throw new AuthError("The staff code must be 4–8 digits.");
    if (pin === staffPin) throw new AuthError("The owner code and the staff code must be different.");
    if (this.pendingCount() >= MAX_PENDING) {
      throw new AuthError("We have too many sign-ups waiting right now. Please try again tomorrow or contact us.", 503);
    }
    const salonId = this.nextSalonId();

    const rel = path.join("salons", salonId);
    const dir = path.join(this.root, rel);
    try {
      const auth = new Auth(dir);
      auth.addUser(username, password);
      auth.setPin("staff", staffPin);
      auth.setPin("owner", pin);
      const store = new SharedState(dir);
      store.apply(`signup-${salonId}`, {
        type: "updateSettings",
        settings: { salonName, phone, address: "" },
      });
      const record: SalonRecord = {
        id: salonId, name: salonName, ownerName, email, phone, username,
        status: "pending", createdAt: new Date().toISOString(), dir: rel,
      };
      this.records.push(record);
      this.save();
      this.opened.set(salonId, { record, store, auth });
      return record;
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw e;
    }
  }

  /** The next free salon ID: one more than the highest given so far, as 5 digits (00001 first). */
  nextSalonId(): string {
    let n = 0;
    for (const r of this.records) if (SALON_NUMBER.test(r.id)) n = Math.max(n, Number(r.id));
    // A folder left from a sign-up that didn't finish must not be reused.
    while (n < MAX_SALON_NUMBER && fs.existsSync(path.join(this.root, "salons", String(n + 1).padStart(5, "0")))) n++;
    if (n >= MAX_SALON_NUMBER) throw new AuthError("Sign-ups are full. Please contact us.", 503);
    return String(n + 1).padStart(5, "0");
  }

  /** Approve, suspend, reject or re-open a salon. Only "active" salons can sign in. */
  setStatus(id: string, status: SalonStatus): SalonRecord {
    const record = this.get(id);
    if (!record) throw new AuthError("No such salon.", 404);
    record.status = status;
    record.decidedAt = new Date().toISOString();
    this.save();
    return record;
  }

  /** The site owner turns gift cards on or off, or changes the customer limit. */
  setPlan(id: string, change: { giftCards?: boolean; customerLimit?: number }): SalonRecord {
    const record = this.get(id);
    if (!record) throw new AuthError("No such salon.", 404);
    if (change.customerLimit !== undefined) {
      if (!(CUSTOMER_LIMITS as readonly number[]).includes(change.customerLimit)) throw new AuthError("Pick one of the customer limits.");
      record.customerLimit = change.customerLimit;
    }
    if (change.giftCards !== undefined) record.giftCards = change.giftCards;
    this.save();
    return record;
  }

  private save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ salons: this.records }, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

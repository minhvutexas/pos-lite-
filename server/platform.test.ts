// @vitest-environment node
import fs from "node:fs";
import http from "node:http";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Auth } from "./auth";
import { createPlatform, ownerAuth } from "./platform";
import { makePrintPolicy } from "./printPolicy";
import { Salons } from "./salons";
import { SharedState } from "./sharedState";
import type { PosState } from "../src/domain/types";

let dir: string;
let server: http.Server;
let base: string;
let salons: Salons;

const start = async (signupOpen = true) => {
  salons = new Salons(dir);
  salons.adoptSingleSalon("main");
  const owner = ownerAuth(dir, { POS_OWNER_USER: "minh", POS_OWNER_PASSWORD: "owner-pass-1" });
  const api = createPlatform(salons, owner, {
    printPolicy: makePrintPolicy({ hosts: "127.0.0.1", ports: "9100" }),
    signupOpen,
    contact: { email: "hello@example.com", phone: "(555) 000-0000" },
  });
  server = http.createServer((req, res) => api(req, res, () => { res.statusCode = 200; res.end("APP"); }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
};

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-platform-")); });
afterEach(async () => {
  if (server) await new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); });
  fs.rmSync(dir, { recursive: true, force: true });
});

const form = (p: string, body: Record<string, string>, cookie = "", headers: Record<string, string> = {}) =>
  fetch(base + p, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", cookie, ...headers },
    body: new URLSearchParams(body),
  });
const get = (p: string, cookie = "") => fetch(base + p, { headers: { cookie }, redirect: "manual" });
const stateOf = async (cookie: string) => ((await (await get("/api/state", cookie)).json()) as { state: PosState }).state;
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

const SALON = {
  salonName: "Amazing Nails", ownerName: "Lan Tran", email: "lan@example.com",
  phone: "713-555-0101", username: "lan", password: "nails-pass-1", pin: "2468", staffPin: "1357",
};

/** Enters the staff code of SALON on this device. */
const enterStaffCode = async (cookie: string) => {
  const res = await fetch(`${base}/api/pin/check`, {
    method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ level: "staff", pin: SALON.staffPin }),
  });
  expect(res.status).toBe(200);
  return cookie;
};

const signIn = (salon: string, username: string, password: string) => form("/login", { salon, username, password, next: "/" });

const ownerCookie = async () => {
  const res = await form("/admin/login", { username: "minh", password: "owner-pass-1" });
  expect(res.status).toBe(303);
  return cookiesOf(res);
};

describe("public site", () => {
  it("shows the introduction page to visitors and the app once signed in", async () => {
    await start();
    const res = await get("/");
    expect(res.status).toBe(200);
    const page = await res.text();
    expect(page).toContain("The front desk for your nail salon");
    expect(page).toContain('href="/signup"');
    expect(page).not.toContain("<script");
    // Cloudflare must not swap the contact email for a script these pages can't run.
    expect(page).toMatch(/<!--email_off-->[\s\S]*hello@example\.com[\s\S]*<!--\/email_off-->/);
    // App code and data stay closed.
    expect((await get("/assets/index.js")).status).toBe(302);
    expect((await get("/api/state")).status).toBe(401);
  });

  it("switches the site pages to Vietnamese and remembers it on this device", async () => {
    await start();
    const sw = await get("/lang?set=vi&next=%2Fsignup");
    expect(sw.status).toBe(303);
    expect(sw.headers.get("location")).toBe("/signup");
    const set = sw.headers.getSetCookie().join("; ");
    expect(set).toContain("pos_lang=vi");
    expect(set).not.toContain("HttpOnly"); // the app reads it too
    const cookie = cookiesOf(sw);

    const signup = await (await get("/signup", cookie)).text();
    expect(signup).toContain('<html lang="vi">');
    expect(signup).toContain("Tạo tài khoản cho tiệm");
    expect(signup).toContain('href="/lang?set=en&amp;next=%2Fsignup"');
    expect(await (await get("/", cookie)).text()).toContain("Quầy tính tiền cho tiệm nail");
    expect(await (await get("/login", cookie)).text()).toContain("Dùng mã tiệm, tên đăng nhập và mật khẩu.");
    // Errors too.
    const wrong = await (await form("/login", { salon: "99999", username: "x", password: "y", next: "/" }, cookie)).text();
    expect(wrong).toContain("Sai mã tiệm, tên đăng nhập hoặc mật khẩu.");

    // A browser set to Vietnamese gets it without choosing; English stays the default.
    const viBrowser = await fetch(base + "/", { headers: { "accept-language": "vi-VN,vi;q=0.9" } });
    expect(await viBrowser.text()).toContain('<html lang="vi">');
    expect(await (await get("/")).text()).toContain('<html lang="en">');
    // Only same-site paths to go back to.
    expect((await get("/lang?set=vi&next=//evil.example")).headers.get("location")).toBe("/");
  });

  it("hides sign-up when POS_SIGNUP=off", async () => {
    await start(false);
    expect(await (await get("/")).text()).not.toContain('href="/signup"');
    expect((await get("/signup")).status).toBe(302);
    const res = await form("/signup", SALON);
    expect(res.status).toBe(303);
    expect(salons.list()).toHaveLength(0);
  });
});

describe("salon sign-up and approval", () => {
  it("signs up a salon that waits for approval, then works once approved", async () => {
    await start();
    const res = await form("/signup", SALON);
    expect(res.status).toBe(200);
    const done = await res.text();
    expect(done).toContain("One more step");
    expect(done).toContain('<p class="id-big">00001</p>');
    // Asks for a screenshot by email or text, to the contact on the intro page.
    expect(done).toContain("Take a screenshot of this page");
    expect(done).toContain('href="mailto:hello@example.com?subject=');
    expect(done).toContain('href="sms:+15550000000?&amp;body=');
    expect(salons.get("00001")).toMatchObject({ status: "pending", email: "lan@example.com", username: "lan" });
    // Nobody's password is kept in the salon list.
    expect(fs.readFileSync(salons.file, "utf8")).not.toContain("nails-pass-1");

    // Right password, but not approved yet: told so, and no session.
    let login = await signIn("00001", "lan", "nails-pass-1");
    expect(login.status).toBe(403);
    expect(await login.text()).toContain("waiting for approval");
    expect(login.headers.get("set-cookie")).toBeNull();
    // Wrong password says nothing about the salon's status.
    login = await signIn("00001", "lan", "wrong-pass-1");
    expect(login.status).toBe(401);
    expect(await login.text()).not.toContain("approval");

    // Approving needs the site owner.
    expect((await form("/admin/salons", { id: "00001", action: "approve" })).headers.get("location")).toBe("/admin");
    expect(salons.get("00001")!.status).toBe("pending");
    const owner = await ownerCookie();
    const admin = await (await get("/admin", owner)).text();
    expect(admin).toContain("Amazing Nails");
    expect(admin).toContain("lan@example.com");
    expect((await form("/admin/salons", { id: "00001", action: "approve" }, owner)).headers.get("location")).toBe("/admin?done=approve");
    expect(salons.get("00001")!.status).toBe("active");

    login = await signIn("00001 ", "lan", "nails-pass-1");
    expect(login.status).toBe(303);
    const salonCookie = cookiesOf(login);
    expect(salonCookie).toContain("pos_salon=00001");
    expect(await (await get("/", salonCookie)).text()).toBe("APP");
    // A new salon starts with no services or technicians: the owner adds their own.
    expect(await stateOf(salonCookie)).toMatchObject({ services: [], staff: [] });
    expect((await stateOf(salonCookie)).settings).toMatchObject({ salonName: "Amazing Nails", phone: "713-555-0101", managerPin: "" });
    expect(await (await get("/api/me", salonCookie)).json()).toEqual({ username: "lan", staff: false, owner: false, ownerAccount: "lan", ownerCodeSet: true });

    // The owner code from sign-up opens the owner screens.
    const pin = await fetch(`${base}/api/pin/check`, { method: "POST", headers: { "Content-Type": "application/json", cookie: salonCookie }, body: JSON.stringify({ level: "owner", pin: "2468" }) });
    expect(pin.status).toBe(200);

    // Suspending signs the salon out on its next request.
    await form("/admin/salons", { id: "00001", action: "suspend" }, owner);
    expect((await get("/api/state", salonCookie)).status).toBe(401);
    login = await signIn("00001", "lan", "nails-pass-1");
    expect(await login.text()).toContain("switched off");
  });

  it("keeps each salon's data and accounts apart", async () => {
    await start();
    await form("/signup", SALON);
    await form("/signup", { ...SALON, salonName: "Pretty Nails", username: "kim", password: "pretty-pass-1" });
    salons.setStatus("00001", "active");
    salons.setStatus("00002", "active");
    const a = await enterStaffCode(cookiesOf(await signIn("00001", "lan", "nails-pass-1")));
    const b = cookiesOf(await signIn("00002", "kim", "pretty-pass-1"));
    // An account from one salon can't sign in to another.
    expect((await signIn("00002", "lan", "nails-pass-1")).status).toBe(401);

    await fetch(`${base}/api/action`, {
      method: "POST", headers: { "Content-Type": "application/json", cookie: a },
      body: JSON.stringify({ opId: "op-a", action: { type: "newTicket", at: "2026-12-21T10:00:00", ticketId: "T1" } }),
    });
    expect((await stateOf(a)).tickets).toHaveLength(1);
    expect((await stateOf(b)).tickets).toHaveLength(0);
    // Swapping the salon cookie with another salon's session gets nothing.
    const mixed = b.replace("pos_salon=00002", "pos_salon=00001");
    expect((await get("/api/state", mixed)).status).toBe(401);
    expect(fs.existsSync(path.join(dir, "salons", "00001", "pos-state.json"))).toBe(true);
  });

  it("explains what's wrong with a sign-up and keeps what was typed", async () => {
    await start();
    let res = await form("/signup", { ...SALON, salonName: " " });
    expect(res.status).toBe(400);
    let page = await res.text();
    expect(page).toContain("Enter your salon");
    expect(page).toContain('value="Lan Tran"');
    expect(page).not.toContain("nails-pass-1");
    res = await form("/signup", { ...SALON, pin: "12" });
    expect(await res.text()).toContain("The owner code must be 4–8 digits");
    res = await form("/signup", { ...SALON, staffPin: SALON.pin });
    expect(await res.text()).toContain("must be different");
    res = await form("/signup", { ...SALON, email: "nope" });
    expect(await res.text()).toContain("email");
    // Failed sign-ups use up no salon ID and leave no folder behind.
    await form("/signup", SALON);
    expect(fs.readdirSync(path.join(dir, "salons"))).toEqual(["00001"]);
    page = await (await form("/signup", { ...SALON, website: "http://spam" })).text();
    expect(page).toContain("Thanks");
    expect(salons.list()).toHaveLength(1);
  });

  it("limits sign-ups from one address", async () => {
    await start();
    for (let i = 0; i < 5; i++) expect((await form("/signup", SALON)).status).toBe(200);
    const res = await form("/signup", SALON);
    expect(res.status).toBe(429);
    expect(salons.list().map((s) => s.id)).toEqual(["00001", "00002", "00003", "00004", "00005"]);
  });

  it("refuses owner actions posted from another site", async () => {
    await start();
    await form("/signup", SALON);
    const owner = await ownerCookie();
    const res = await form("/admin/salons", { id: "00001", action: "approve" }, owner, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(salons.get("00001")!.status).toBe("pending");
  });
});

describe("site owner account", () => {
  it("switches to the username and password from pos.env, even after a random one was made", async () => {
    ownerAuth(dir, {});
    expect(fs.existsSync(path.join(dir, "platform", "owner-login.txt"))).toBe(true);
    // The old random-password account is replaced by the one from pos.env.
    let owner = ownerAuth(dir, { POS_OWNER_USER: "Minh", POS_OWNER_PASSWORD: "my-own-pass-1" });
    expect(owner.listUsers().map((u) => u.username)).toEqual(["minh"]);
    expect(() => owner.login("minh", "my-own-pass-1", "ip")).not.toThrow();
    expect(fs.existsSync(path.join(dir, "platform", "owner-login.txt"))).toBe(false);
    // A changed password in pos.env wins after a restart, and old sign-ins stop working.
    const old = owner.login("minh", "my-own-pass-1", "ip");
    owner = ownerAuth(dir, { POS_OWNER_USER: "minh", POS_OWNER_PASSWORD: "newer-pass-22" });
    expect(owner.check(old)).toBeNull();
    expect(() => owner.login("minh", "my-own-pass-1", "ip")).toThrow();
    const current = owner.login("minh", "newer-pass-22", "ip");
    // Restarting with the same settings keeps you signed in; a too-short password is ignored.
    owner = ownerAuth(dir, { POS_OWNER_USER: "minh", POS_OWNER_PASSWORD: "newer-pass-22" });
    expect(owner.check(current)).not.toBeNull();
    owner = ownerAuth(dir, { POS_OWNER_USER: "minh", POS_OWNER_PASSWORD: "short" });
    expect(owner.check(current)).not.toBeNull();
    expect(() => owner.login("minh", "newer-pass-22", "ip")).not.toThrow();
  });

  it("makes a random password once and saves it for you", () => {
    const owner = ownerAuth(dir, {});
    expect(owner.listUsers().map((u) => u.username)).toEqual(["owner"]);
    const note = fs.readFileSync(path.join(dir, "platform", "owner-login.txt"), "utf8");
    expect(note).toMatch(/Password: \S{8,}/);
    ownerAuth(dir, {});
    expect(fs.readFileSync(path.join(dir, "platform", "owner-login.txt"), "utf8")).toBe(note);
  });
});

describe("a server used before sign-ups", () => {
  it("keeps the old salon working under salon ID main", async () => {
    const old = new SharedState(dir);
    old.apply("op1", { type: "newTicket", at: "2026-12-01T10:00:00", ticketId: "T1" });
    const auth = new Auth(dir);
    auth.ensureFirstUser({ POS_ADMIN_USER: "admin", POS_ADMIN_PASSWORD: "admin-pass-1" });
    await start();
    expect(salons.get("main")).toMatchObject({ status: "active", dir: ".", username: "admin" });
    const c = cookiesOf(await signIn("main", "admin", "admin-pass-1"));
    expect((await stateOf(c)).tickets).toHaveLength(1);
    // Only once.
    expect(new Salons(dir).adoptSingleSalon("main")).toBeNull();
  });

  it("numbers new salons after the old one", async () => {
    new Auth(dir).ensureFirstUser({ POS_ADMIN_USER: "admin", POS_ADMIN_PASSWORD: "admin-pass-1" });
    await start();
    expect(salons.signUp({ ...SALON }).id).toBe("00001");
    expect(salons.signUp({ ...SALON }).id).toBe("00002");
    expect(salons.list().map((s) => s.id)).toEqual(["main", "00001", "00002"]);
  });

  it("does nothing on a new server", async () => {
    await start();
    expect(salons.list()).toEqual([]);
  });
});

describe("plans set by the site owner", () => {
  const action = (cookie: string, act: unknown, opId = `op-${Math.random()}`) =>
    fetch(`${base}/api/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ opId, action: act }),
    });
  const customer = (i: number) => ({
    id: `C${i}`, name: `Client ${i}`, phone: `713555${String(i).padStart(4, "0")}`, points: 0, visits: 0, totalSpentCents: 0, createdAt: "2026-12-21T10:00:00Z",
  });
  const approvedSalon = async () => {
    await start();
    await form("/signup", SALON);
    salons.setStatus("00001", "active");
    return enterStaffCode(cookiesOf(await signIn("00001", "lan", "nails-pass-1")));
  };

  it("keeps gift cards off until the owner turns them on", async () => {
    const cookie = await approvedSalon();
    expect(await (await get("/api/plan", cookie)).json()).toEqual({
      giftCards: false, customerLimit: 100, contact: { email: "hello@example.com", phone: "(555) 000-0000" },
    });
    const sell = { type: "sellGiftCard", at: "2026-12-21T10:00:00Z", code: "GC1", amountCents: 5000, method: "cash", customerName: "" };
    const refused = await action(cookie, sell);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "plan" });
    expect((await stateOf(cookie)).giftCards).toEqual([]);

    const owner = await ownerCookie();
    const on = await form("/admin/salon/giftcards", { id: "00001", on: "1" }, owner);
    expect(on.headers.get("location")).toBe("/admin/salon?id=00001&done=giftcards-on");
    expect(await (await get(on.headers.get("location")!, owner)).text()).toContain("Gift cards turned on");
    expect((await action(cookie, sell)).status).toBe(200);
    expect((await stateOf(cookie)).giftCards).toHaveLength(1);
    // Saved with the salon, so it survives a restart.
    expect(new Salons(dir).get("00001")).toMatchObject({ giftCards: true });
    // Only the owner can change it.
    await form("/admin/salon/giftcards", { id: "00001", on: "0" }, cookie);
    expect(salons.get("00001")!.giftCards).toBe(true);
  });

  it("stops at 100 customers until the owner raises the limit", async () => {
    const cookie = await approvedSalon();
    const { store } = salons.open("00001");
    for (let i = 1; i <= 99; i++) store.apply(`seed-${i}`, { type: "upsertCustomer", customer: customer(i) });
    expect((await action(cookie, { type: "upsertCustomer", customer: customer(100) })).status).toBe(200);
    expect((await stateOf(cookie)).customers).toHaveLength(100);

    // The 101st is refused; editing an existing customer still works.
    const refused = await action(cookie, { type: "upsertCustomer", customer: customer(101) });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toContain("limit of 100 customers");
    expect((await action(cookie, { type: "upsertCustomer", customer: { ...customer(5), name: "Renamed" } })).status).toBe(200);
    // A new client at the kiosk still gets a ticket, as a walk-in with their name.
    const checkIn = { type: "checkIn", at: "2026-12-21T10:00:00Z", ticketId: "T1", customer: customer(102), serviceIds: [], lineIds: [] };
    expect((await action(cookie, checkIn)).status).toBe(200);
    let state = await stateOf(cookie);
    expect(state.customers).toHaveLength(100);
    expect(state.tickets.at(-1)).toMatchObject({ id: "T1", customerId: null, customerName: "Client 102" });

    const owner = await ownerCookie();
    const admin = await (await get("/admin", owner)).text();
    expect(admin).toContain("100 / 100 customers");
    expect(admin).toContain('href="/admin/salon?id=00001"');
    expect((await form("/admin/salon/plan", { id: "00001", customerLimit: "250" }, owner)).status).toBe(400);
    const raised = await form("/admin/salon/plan", { id: "00001", customerLimit: "1000" }, owner);
    expect(raised.headers.get("location")).toBe("/admin/salon?id=00001&done=limit");
    expect(await (await get("/admin/salon?id=00001", owner)).text()).toContain("100 / 1,000 customers");
    expect((await action(cookie, { type: "upsertCustomer", customer: customer(101) })).status).toBe(200);
    state = await stateOf(cookie);
    expect(state.customers).toHaveLength(101);
  });

  it("lets the owner reset a salon user's password", async () => {
    const cookie = await approvedSalon();
    const owner = await ownerCookie();
    const page = await (await get("/admin/salon?id=00001", owner)).text();
    expect(page).toContain("Reset a password");
    expect(page).toContain('name="username" value="lan"');

    // Too short is refused and nothing changes.
    let res = await form("/admin/salon/password", { id: "00001", username: "lan", password: "short" }, owner);
    expect(res.status).toBe(400);
    expect((await signIn("00001", "lan", "nails-pass-1")).status).toBe(303);

    res = await form("/admin/salon/password", { id: "00001", username: "lan", password: "brand-new-pass" }, owner);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("brand-new-pass");
    // Signed out everywhere; only the new password works.
    expect((await get("/api/state", cookie)).status).toBe(401);
    expect((await signIn("00001", "lan", "nails-pass-1")).status).toBe(401);
    expect((await signIn("00001", "lan", "brand-new-pass")).status).toBe(303);

    // Left empty, a password is made and shown once.
    res = await form("/admin/salon/password", { id: "00001", username: "lan", password: "" }, owner);
    const made = /class="new-pass">([^<]+)</.exec(await res.text())?.[1];
    expect(made?.length).toBeGreaterThanOrEqual(8);
    expect((await signIn("00001", "lan", made!)).status).toBe(303);

    // Not without the owner's sign-in.
    res = await form("/admin/salon/password", { id: "00001", username: "lan", password: "hacker-pass-1" });
    expect(res.headers.get("location")).toBe("/admin");
    expect((await signIn("00001", "lan", "hacker-pass-1")).status).toBe(401);
  });
});

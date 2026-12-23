// @vitest-environment node
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testPageDoc } from "../src/domain/printDoc";
import { demoState } from "../src/domain/seed";
import type { PrinterSettings } from "../src/domain/types";
import { Auth } from "./auth";
import { clientIp, createApi } from "./plugin";
import {
  checkPrinter, encodeEscPos, listCupsPrinters, parseLpstat, printDocument, resolveNetworkTarget, sendToNetworkPrinter, toPrinterText,
} from "./printer";
import { cupsNameAllowed, hostAllowed, makePrintPolicy, printPolicyFromEnv, type PrintPolicy } from "./printPolicy";
import { BadActionError, SharedState } from "./sharedState";

const AT = "2026-10-17T15:00:00";
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-test-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const checkIn = (ticketId: string) => ({
  type: "checkIn" as const, at: AT, ticketId, customer: null, walkInName: "Jen", serviceIds: ["s-ped"], lineIds: [`L-${ticketId}`],
});

/** A pretend receipt printer: accepts one TCP connection and keeps what it receives. */
function fakePrinter(): Promise<{ port: number; received: Promise<Buffer>; close: () => void }> {
  return new Promise((resolve) => {
    let gotData: (b: Buffer) => void;
    const received = new Promise<Buffer>((r) => (gotData = r));
    const server = net.createServer((sock) => {
      const chunks: Buffer[] = [];
      sock.on("data", (c) => chunks.push(c));
      sock.on("end", () => gotData(Buffer.concat(chunks)));
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ port: (server.address() as net.AddressInfo).port, received, close: () => server.close() });
    });
  });
}

const printer = (port: number): PrinterSettings => ({ mode: "network", host: "127.0.0.1", port, cupsName: "", paperWidthMm: 80, autoPrint: false });
/** The fake printers listen on localhost, which the default policy refuses. */
const localPolicy = (...ports: number[]): PrintPolicy => makePrintPolicy({ hosts: "127.0.0.1", ports: ports.join(",") || "9100" });

describe("shared state on the server", () => {
  it("saves every change and loads it again after a restart", () => {
    const a = new SharedState(dir);
    expect(a.snapshot()).toMatchObject({ version: 0, fresh: true });
    a.apply("op1", checkIn("T1"));
    a.apply("op2", checkIn("T2"));
    const b = new SharedState(dir);
    expect(b.snapshot()).toMatchObject({ version: 2, fresh: false });
    expect(b.snapshot().state.tickets.map((t) => t.number)).toEqual([1, 2]);
    expect(fs.readdirSync(path.join(dir, "backups"))).toHaveLength(1);
  });

  it("ignores a retried op and refuses broken ones", () => {
    const s = new SharedState(dir);
    s.apply("op1", checkIn("T1"));
    expect(s.apply("op1", checkIn("T1"))).toEqual({ version: 1, duplicate: true });
    expect(s.snapshot().state.tickets).toHaveLength(1);
    expect(() => s.apply("op2", { type: "nope" } as never)).toThrow(BadActionError);
    expect(() => s.apply("op3", { type: "addLine" } as never)).not.toThrow(); // unknown ticket: no change
    expect(() => s.apply("", checkIn("T9"))).toThrow(BadActionError);
    expect(s.snapshot().state.tickets).toHaveLength(1);
  });

  it("takes a device's old data only while the server is empty", () => {
    const s = new SharedState(dir);
    const old = { ...demoState(), customers: [{ id: "C1", name: "Mai", phone: "7135550101", points: 5, visits: 1, totalSpentCents: 0, createdAt: AT }] };
    expect(s.importInitial("imp1", old)).toBe(true);
    expect(s.importInitial("imp2", demoState())).toBe(false);
    expect(s.snapshot().state.customers).toHaveLength(1);
  });

  it("tells subscribers about each change", () => {
    const s = new SharedState(dir);
    const seen: number[] = [];
    const off = s.subscribe((e) => seen.push(e.version));
    s.apply("a", checkIn("T1"));
    off();
    s.apply("b", checkIn("T2"));
    expect(seen).toEqual([1]);
  });
});

describe("receipt printer connector", () => {
  it("encodes ESC/POS: init, bold, cut, plain ASCII", () => {
    const bytes = encodeEscPos([{ kind: "text", text: "Nguyễn Thị Đào", bold: true }], 80);
    expect([...bytes.subarray(0, 2)]).toEqual([0x1b, 0x40]);
    expect(bytes.includes(Buffer.from([0x1b, 0x45, 1]))).toBe(true);
    expect([...bytes.subarray(-4)]).toEqual([0x1d, 0x56, 0x42, 0x03]);
    expect(bytes.toString("latin1")).toContain("Nguyen Thi Dao");
    expect(toPrinterText("Café – “ok” ✓")).toBe('Cafe - "ok" ?');
  });

  it("sends a test page to a network printer", async () => {
    const p = await fakePrinter();
    try {
      await sendToNetworkPrinter(printer(p.port), encodeEscPos(testPageDoc(demoState().settings), 80), { policy: localPolicy(p.port) });
      expect((await p.received).toString("latin1")).toContain("PRINTER TEST");
    } finally {
      p.close();
    }
  });

  it("explains why a network printer can't be reached", async () => {
    const p = await fakePrinter();
    p.close(); // nothing listens on this port any more
    await new Promise((r) => setTimeout(r, 50));
    const policy = localPolicy(p.port);
    await expect(sendToNetworkPrinter(printer(p.port), undefined, { policy })).rejects.toThrow(/refused the connection/);
    await expect(sendToNetworkPrinter({ ...printer(9100), host: "" }, undefined, { policy })).rejects.toThrow(/IP address/);
    await expect(sendToNetworkPrinter({ ...printer(70000) }, undefined, { policy })).rejects.toThrow(/Port/);
  });

  it("reads the CUPS printer list", () => {
    const out = "printer EPSON_TM_T20 is idle.  enabled since Sat 18 Oct 2026\nprinter Star disabled since Fri -\n\treason unknown\n";
    expect(parseLpstat(out)).toEqual([
      { name: "EPSON_TM_T20", status: "is idle. enabled since Sat 18 Oct 2026" },
      { name: "Star", status: "disabled since Fri -" },
    ]);
  });
});

describe("printer allow list", () => {
  const lan = makePrintPolicy(); // the defaults: private LAN, ports 9100-9102

  it("allows only private LAN addresses by default", () => {
    for (const ip of ["192.168.1.50", "10.0.0.7", "172.16.4.2", "::ffff:192.168.1.50"]) expect(hostAllowed(lan, ip)).toBe(true);
    for (const ip of ["127.0.0.1", "169.254.169.254", "8.8.8.8", "172.32.0.1", "::1", "fe80::1", "0.0.0.0", "not-an-ip"])
      expect(hostAllowed(lan, ip)).toBe(false);
  });

  it("refuses loopback, cloud metadata, public hosts and odd ports before connecting", async () => {
    const at = (host: string, port = 9100) => ({ ...printer(port), host });
    await expect(resolveNetworkTarget(at("192.168.1.50"), lan)).resolves.toBe("192.168.1.50");
    await expect(resolveNetworkTarget(at("127.0.0.1"), lan)).rejects.toThrow(/isn't an allowed printer address/);
    await expect(resolveNetworkTarget(at("localhost"), lan)).rejects.toThrow(/isn't an allowed printer address/);
    await expect(resolveNetworkTarget(at("169.254.169.254", 80), lan)).rejects.toThrow(/Port 80 isn't allowed/);
    await expect(resolveNetworkTarget(at("169.254.169.254"), lan)).rejects.toThrow(/isn't an allowed printer address/);
    await expect(resolveNetworkTarget(at("192.168.1.50", 22), lan)).rejects.toThrow(/Port 22/);
  });

  it("reads the allow list from the environment", () => {
    const p = printPolicyFromEnv({ POS_PRINTER_HOSTS: "192.168.1.50, 10.1.0.0/16", POS_PRINTER_PORTS: "9100", POS_CUPS_PRINTERS: "Receipt" });
    expect(p.enabled).toBe(true);
    expect(hostAllowed(p, "192.168.1.50")).toBe(true);
    expect(hostAllowed(p, "192.168.1.51")).toBe(false);
    expect(hostAllowed(p, "10.1.200.3")).toBe(true);
    expect(p.ports).toEqual([9100]);
    expect(cupsNameAllowed(p, "Receipt")).toBe(true);
    expect(cupsNameAllowed(p, "Office")).toBe(false);
    expect(printPolicyFromEnv({ POS_SERVER_PRINTING: "off" }).enabled).toBe(false);
    expect(() => printPolicyFromEnv({ POS_PRINTER_HOSTS: "printer.local" })).toThrow(/not an IP/);
  });

  it("only passes safe CUPS queue names to lp", () => {
    expect(cupsNameAllowed(lan, "EPSON_TM-T20.2")).toBe(true);
    for (const bad of ["-hevil.example", "a b", "a;rm", "", "x".repeat(200)]) expect(cupsNameAllowed(lan, bad)).toBe(false);
  });

  it("does nothing at all when server printing is off", async () => {
    const off = makePrintPolicy({ enabled: false });
    await expect(checkPrinter(printer(9100), off)).rejects.toThrow(/print dialog/);
    await expect(listCupsPrinters(off)).rejects.toThrow(/print dialog/);
    await expect(printDocument({ ...printer(9100), mode: "cups", cupsName: "Receipt" }, [], off)).rejects.toThrow(/print dialog/);
  });

  it("refuses a print job that would empty the paper roll", async () => {
    const long = Array.from({ length: 1000 }, () => ({ kind: "rule" as const }));
    await expect(printDocument(printer(9100), long, localPolicy())).rejects.toThrow(/too long/);
  });
});

describe("HTTP API", () => {
  let server: http.Server;
  let base: string;
  let policy: PrintPolicy;
  let cookie = "";
  let auth: Auth;
  beforeEach(async () => {
    policy = localPolicy();
    auth = new Auth(dir);
    auth.ensureFirstUser({ POS_ADMIN_USER: "owner", POS_ADMIN_PASSWORD: "salon-pass-1" });
    const api = createApi(new SharedState(dir), auth, policy);
    server = http.createServer((req, res) => api(req, res, () => { res.statusCode = 404; res.end("not api"); }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    cookie = await signIn("owner", "salon-pass-1");
  });

  /** Posts the sign-in form like a browser and returns the session cookie. */
  const signIn = async (username: string, password: string) => {
    const res = await fetch(`${base}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username, password, next: "/?kiosk" }),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/?kiosk");
    return res.headers.get("set-cookie")!.split(";")[0];
  };
  const get = (p: string, c = cookie) => fetch(base + p, { headers: { cookie: c }, redirect: "manual" });
  afterEach(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));

  const post = (p: string, body: unknown, c = cookie) =>
    fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", cookie: c }, body: JSON.stringify(body) });

  it("answers health, state and actions, and leaves other paths alone", async () => {
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ ok: true, app: "pos-unijv", serverPrinting: true });
    expect((await post("/api/action", { opId: "o1", action: checkIn("T1") })).status).toBe(200);
    const snap = await (await get("/api/state")).json();
    expect(snap).toMatchObject({ version: 1, recentOps: ["o1"] });
    await post("/api/pin/check", { level: "staff", pin: "1234" });
    expect((await post("/api/action", { opId: "o2", action: { type: "bogus" } })).status).toBe(400);
    expect((await get("/index.html")).status).toBe(404);
    expect(await (await get("/index.html")).text()).toBe("not api");
  });

  it("streams changes to connected devices", async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/events`, { signal: ctrl.signal, headers: { cookie } });
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain("event: hello");
    await post("/api/action", { opId: "o1", action: checkIn("T1") });
    const next = new TextDecoder().decode((await reader.read()).value);
    expect(JSON.parse(next.replace(/^data: /, ""))).toMatchObject({ version: 1, opId: "o1", action: { type: "checkIn" } });
    ctrl.abort();
  });

  it("prints through the API and reports printer errors as 400", async () => {
    const p = await fakePrinter();
    policy.ports.push(p.port);
    try {
      const ok = await post("/api/printer/print", { printer: printer(p.port), doc: testPageDoc(demoState().settings) });
      expect(ok.status).toBe(200);
      expect((await p.received).toString("latin1")).toContain("receipt printer is ready");
      const check = await post("/api/printer/check", { printer: { ...printer(p.port), host: "" } });
      expect(check.status).toBe(400);
      expect(((await check.json()) as { error: string }).error).toMatch(/IP address/);
    } finally {
      p.close();
    }
  });

  it("answers 403 for printers off the allow list, without connecting", async () => {
    const res = await post("/api/printer/print", { printer: { ...printer(9100), host: "8.8.8.8" }, doc: [] });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "printer_not_allowed" });
  });

  it("tells devices when server printing is off, so they use the print dialog", async () => {
    policy.enabled = false;
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({ serverPrinting: false });
    const res = await post("/api/printer/print", { printer: printer(9100), doc: [] });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "server_printing_off" });
    expect((await get("/api/printers")).status).toBe(403);
  });

  it("keeps the site and every /api route closed until you sign in", async () => {
    const page = await get("/register?x=1", "");
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe("/login?next=%2Fregister%3Fx%3D1");
    expect((await get("/login", "")).status).toBe(200);
    for (const p of ["/api/state", "/api/events", "/api/printers", "/api/me", "/api/users"]) {
      expect((await get(p, "")).status, p).toBe(401);
    }
    expect((await post("/api/action", { opId: "x", action: checkIn("T1") }, "")).status).toBe(401);
    expect((await post("/api/action", { opId: "x", action: checkIn("T1") }, "pos_session=forged")).status).toBe(401);
    expect((await get("/api/health", "")).status).toBe(200); // start.sh --check uses it
    expect(await (await get("/api/me")).json()).toEqual({ username: "owner", staff: false, owner: false, ownerAccount: "owner", ownerCodeSet: false });
  });

  it("shows phones a 'use a tablet or computer' page instead of the sign-in form", async () => {
    const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
    const page = await fetch(`${base}/login`, { headers: { "user-agent": phone } });
    expect(page.status).toBe(200);
    const body = await page.text();
    expect(body).toContain("Open POS UniJV on a tablet or computer");
    expect(body).not.toContain('name="password"');
    const res = await fetch(`${base}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "user-agent": phone },
      body: new URLSearchParams({ username: "owner", password: "salon-pass-1" }),
    });
    expect(res.headers.get("set-cookie")).toBeNull();
    const tablet = "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    expect(await (await fetch(`${base}/login`, { headers: { "user-agent": tablet } })).text()).toContain('name="password"');
  });

  it("refuses a wrong password, then stops guessing", async () => {
    const bad = () => fetch(`${base}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username: "owner", password: "nope" }),
    });
    const first = await bad();
    expect(first.status).toBe(401);
    expect(first.headers.get("set-cookie")).toBeNull();
    expect(await first.text()).toContain("Wrong username or password.");
    for (let i = 0; i < 9; i++) await bad();
    expect((await bad()).status).toBe(429);
  });

  it("signs out", async () => {
    const res = await fetch(`${base}/logout`, { method: "POST", headers: { cookie }, redirect: "manual" });
    expect(res.headers.get("location")).toBe("/login");
    expect((await get("/api/state")).status).toBe(401);
  });

  it("refuses form posts to the API (cross-site requests)", async () => {
    const res = await fetch(`${base}/api/action`, {
      method: "POST", headers: { cookie, "Content-Type": "text/plain" }, body: JSON.stringify({ opId: "o", action: checkIn("T1") }),
    });
    expect(res.status).toBe(415);
  });

  const setOwnerCode = async () => {
    expect((await post("/api/pin/owner", { password: "salon-pass-1", pin: "7777" })).status).toBe(200);
  };
  const act = (opId: string, action: object, c = cookie) => post("/api/action", { opId, action }, c);

  it("never sends the codes to the browser, and checks them on the server", async () => {
    await setOwnerCode();
    await act("s1", { type: "updateSettings", settings: { managerPin: "9999", staffPin: "8888", salonName: "Mai Nails" } });
    const snap = (await (await get("/api/state")).json()) as { state: { settings: object } };
    expect(snap.state.settings).toMatchObject({ managerPin: "", staffPin: "", salonName: "Mai Nails" });
    expect(fs.readFileSync(path.join(dir, "pos-state.json"), "utf8")).not.toMatch(/9999|8888/);
    expect((await post("/api/pin/check", { level: "owner", pin: "9999" })).status).toBe(403);
    expect((await post("/api/pin/check", { level: "staff", pin: "8888" })).status).toBe(403);
    expect(fs.readFileSync(path.join(dir, "auth.json"), "utf8")).not.toMatch(/7777|salon-pass-1/);
  });

  it("opens the everyday functions with the staff code, but not Payroll and Settings", async () => {
    await setOwnerCode();
    const desk = await signIn("owner", "salon-pass-1");
    // Customers can check in on a device nobody has unlocked; nothing else works there.
    expect((await act("a1", checkIn("T1"), desk)).status).toBe(200);
    const locked = await act("a2", { type: "newTicket", at: "2026-12-22T10:00:00", ticketId: "T2" }, desk);
    expect(locked.status).toBe(403);
    expect(await locked.json()).toMatchObject({ code: "staff_code" });

    expect((await post("/api/pin/check", { level: "staff", pin: "1234" }, desk)).status).toBe(200);
    expect((await act("a2", { type: "newTicket", at: "2026-12-22T10:00:00", ticketId: "T2" }, desk)).status).toBe(200);
    expect((await act("a3", { type: "voidTicket", at: "2026-12-22T10:00:00", ticketId: "T2", reason: "x" }, desk)).status).toBe(200);
    for (const type of ["updateSettings", "upsertStaff", "upsertService", "replaceState", "saveShift", "deleteShift", "payStaff", "undoPayStaff"]) {
      const res = await act(`o-${type}`, { type }, desk);
      expect(res.status, type).toBe(400);
      expect(await res.json(), type).toMatchObject({ code: "owner_code" });
    }
    expect((await get("/api/users", desk)).status).toBe(403);
    expect((await post("/api/pin", { level: "staff", pin: "5555" }, desk)).status).toBe(403);
    expect((await post("/api/pin/check", { level: "owner", pin: "1234" }, desk)).status).toBe(403);
    // The owner code works at the staff prompt too, without opening the owner screens.
    expect((await post("/api/pin/check", { level: "staff", pin: "7777" }, desk)).status).toBe(200);
    expect((await get("/api/users", desk)).status).toBe(403);
    expect((await post("/api/pin/check", { level: "owner", pin: "7777" }, desk)).status).toBe(200);
    expect((await get("/api/users", desk)).status).toBe(200);
    await post("/api/pin/lock", { level: "owner" }, desk);
    expect(await (await get("/api/me", desk)).json()).toMatchObject({ staff: true, owner: false });
    await post("/api/pin/lock", { level: "staff" }, desk);
    expect(await (await get("/api/me", desk)).json()).toMatchObject({ staff: false, owner: false });
  });

  it("changes a code, and other devices then need the new one", async () => {
    await setOwnerCode();
    const desk = await signIn("owner", "salon-pass-1");
    await post("/api/pin/check", { level: "staff", pin: "1234" }, desk);
    expect((await post("/api/pin", { level: "staff", pin: "7777" })).status).toBe(400); // same as the owner code
    expect((await post("/api/pin", { level: "staff", pin: "5555" })).status).toBe(200);
    expect(await (await get("/api/me", desk)).json()).toMatchObject({ staff: false });
    expect(await (await get("/api/me")).json()).toMatchObject({ staff: true, owner: true });
    expect((await post("/api/pin/check", { level: "staff", pin: "1234" }, desk)).status).toBe(403);
    expect((await post("/api/pin/check", { level: "staff", pin: "5555" }, desk)).status).toBe(200);
  });

  it("lets the owner give each person their own code, change it and take it away", async () => {
    await setOwnerCode();
    const desk = await signIn("owner", "salon-pass-1");
    const pin = (username: string, code: string, c = cookie) => post("/api/users/pin", { username, pin: code }, c);
    const enter = async (code: string, level = "staff") => (await post("/api/pin/check", { level, pin: code }, desk)).status;
    const deskOpen = async () => ((await (await get("/api/me", desk)).json()) as { staff: boolean }).staff;

    expect((await post("/api/users", { username: "kim", password: "kim-pass-1", pin: "2222" })).status).toBe(200);
    expect((await post("/api/users", { username: "vy", password: "vy-pass-12" })).status).toBe(200);
    expect(await (await get("/api/users")).json()).toMatchObject([{ username: "owner", hasCode: false }, { username: "kim", hasCode: true }, { username: "vy", hasCode: false }]);
    expect(await enter("2222")).toBe(200);
    expect((await pin("vy", "3333", desk)).status).toBe(403); // only the owner
    expect(await enter("2222", "owner")).toBe(403); // not Payroll or Settings
    for (const taken of ["2222", "1234", "7777", "12"]) expect((await pin("vy", taken)).status, taken).toBe(400);
    expect((await post("/api/pin", { level: "staff", pin: "2222" })).status).toBe(400);
    expect((await pin("nobody", "3333")).status).toBe(404);
    expect((await pin("vy", "3333")).status).toBe(200);
    expect(await deskOpen()).toBe(true); // someone else's code doesn't matter here

    // A new staff code leaves a device opened with a personal code alone; a new personal code locks it.
    await post("/api/pin", { level: "staff", pin: "5555" });
    expect(await deskOpen()).toBe(true);
    expect((await pin("kim", "4444")).status).toBe(200);
    expect(await deskOpen()).toBe(false);
    expect(await enter("2222")).toBe(403);
    expect(await enter("4444")).toBe(200);
    expect((await pin("kim", "")).status).toBe(200);
    expect(await deskOpen()).toBe(false);
    expect(await enter("4444")).toBe(403);

    expect(await enter("3333")).toBe(200);
    await post("/api/users/remove", { username: "vy" });
    expect(await deskOpen()).toBe(false);
    expect(await enter("3333")).toBe(403);
  });

  it("sets the owner code only with the password of the owner's account", async () => {
    await setOwnerCode();
    await post("/api/users", { username: "desk", password: "front-desk-1" });
    const desk = await signIn("desk", "front-desk-1");
    expect((await post("/api/pin/owner", { password: "front-desk-1", pin: "5555" }, desk)).status).toBe(403);
    expect((await post("/api/pin/owner", { password: "salon-pass-1", pin: "1234" }, desk)).status).toBe(400); // the staff code
    await post("/api/pin/owner", { password: "salon-pass-1", pin: "5555" }, desk);
    // Now from desk's device: the owner's account can't be removed, so its password stays the owner's.
    expect((await post("/api/users/remove", { username: "owner" }, desk)).status).toBe(400);
    expect((await get("/api/users")).status).toBe(403); // the first device is locked by the new code
  });

  it("lets the owner add, reset and remove accounts", async () => {
    await setOwnerCode();
    expect((await post("/api/users", { username: "Desk", password: "short" })).status).toBe(400);
    expect((await post("/api/users", { username: "Desk", password: "front-desk-1" })).status).toBe(200);
    expect(((await (await get("/api/users")).json()) as { username: string }[]).map((u: { username: string }) => u.username)).toEqual(["owner", "desk"]);
    const desk = await signIn("desk", "front-desk-1");
    expect((await get("/api/state", desk)).status).toBe(200);
    expect((await post("/api/users/password", { username: "desk", password: "front-desk-2" })).status).toBe(200);
    expect((await get("/api/state", desk)).status).toBe(401); // reset signs the account out everywhere
    const desk2 = await signIn("desk", "front-desk-2");
    expect((await post("/api/users/remove", { username: "owner" })).status).toBe(400); // yourself
    expect((await post("/api/users/remove", { username: "desk" })).status).toBe(200);
    expect((await get("/api/state", desk2)).status).toBe(401);
  });

  it("changes your own password and keeps you signed in", async () => {
    expect((await post("/api/me/password", { current: "wrong-one", password: "brand-new-pass" })).status).toBe(403);
    expect((await post("/api/me/password", { current: "salon-pass-1", password: "brand-new-pass" })).status).toBe(200);
    expect((await get("/api/state")).status).toBe(200);
    await signIn("owner", "brand-new-pass");
  });
});

describe("visitor address for the wrong-password limit", () => {
  const req = (headers: Record<string, string>) =>
    ({ headers, socket: { remoteAddress: "127.0.0.1" } }) as unknown as http.IncomingMessage;

  it("uses Cloudflare's CF-Connecting-IP, not a made-up X-Forwarded-For", () => {
    const r = req({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.2.3.4, 203.0.113.7" });
    expect(clientIp(r, "cloudflare")).toBe("203.0.113.7");
    expect(clientIp(req({}), "cloudflare")).toBe("127.0.0.1");
  });

  it("with POS_TRUST_PROXY=1 takes the entry added by your own proxy, not the visitor's", () => {
    expect(clientIp(req({ "x-forwarded-for": "6.6.6.6, 198.51.100.9" }), "1")).toBe("198.51.100.9");
  });

  it("ignores the headers when no proxy is trusted", () => {
    expect(clientIp(req({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6" }), undefined)).toBe("127.0.0.1");
  });

  it("keeps locking out one visitor who fakes X-Forwarded-For through Cloudflare", async () => {
    const auth = new Auth(dir);
    auth.ensureFirstUser({ POS_ADMIN_PASSWORD: "first-pass-1" });
    const prev = process.env.POS_TRUST_PROXY;
    process.env.POS_TRUST_PROXY = "cloudflare";
    const server = http.createServer(createApi(new SharedState(dir), auth) as unknown as http.RequestListener);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 51; i++) {
        const res = await fetch(`${base}/login`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": `10.0.${i}.1` },
          body: new URLSearchParams({ username: `guess${i}`, password: "nope" }),
        });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 50).every((s) => s === 401)).toBe(true);
      expect(statuses[50]).toBe(429);
    } finally {
      process.env.POS_TRUST_PROXY = prev;
      server.closeAllConnections();
      server.close();
    }
  });
});

describe("owner and staff codes", () => {
  const MIN = 60_000;
  const setUp = () => {
    const auth = new Auth(dir);
    auth.ensureFirstUser({ POS_ADMIN_USER: "lan", POS_ADMIN_PASSWORD: "first-pass-1" });
    return { auth, login: () => auth.login("lan", "first-pass-1", "ip") };
  };

  it("turns the manager PIN of an existing salon into the staff code, and leaves the owner code to choose", () => {
    const { auth, login } = setUp();
    auth.setPin("staff", "2580");
    const t = login();
    // What auth.json looked like before there were two codes.
    const file = path.join(dir, "auth.json");
    const old = JSON.parse(fs.readFileSync(file, "utf8"));
    delete old.ownerPinHash;
    old.sessions = old.sessions.map(({ id, username, createdAt, lastSeen }: Record<string, unknown>) =>
      ({ id, username, createdAt, lastSeen, managerUntil: Date.now() + 60 * MIN }));
    fs.writeFileSync(file, JSON.stringify(old));

    const updated = new Auth(dir);
    expect(updated.hasOwnerPin()).toBe(false);
    // The front desk keeps working; someone who opened Payroll with the old PIN no longer has it open.
    expect(updated.check(t)).toEqual({ username: "lan", staff: true, owner: false });
    expect(() => updated.unlock(t, "owner", "2580")).toThrow("Choose an owner code first.");
    expect(() => updated.setOwnerPinWithPassword(t, "wrong-pass", "7777", "ip")).toThrow("That password is wrong.");
    updated.setOwnerPinWithPassword(t, "first-pass-1", "7777", "ip");
    expect(() => updated.unlock(t, "owner", "2580")).toThrow("Wrong code.");
    expect(() => updated.unlock(t, "staff", "2580")).not.toThrow();
    expect(() => new Auth(dir).unlock(t, "owner", "7777")).not.toThrow();
  });

  it("limits guesses at the owner code even when staff sign in again or enter their own code", () => {
    const { auth, login } = setUp();
    auth.setPin("owner", "7777");
    for (let i = 0; i < 10; i++) {
      const t = login();
      expect(() => auth.unlock(t, "owner", `${1000 + i}`)).toThrow("Wrong code.");
      auth.unlock(t, "staff", "1234");
    }
    const t = login();
    expect(() => auth.unlock(t, "owner", "7777")).toThrow("Too many wrong codes.");
    expect(() => auth.unlock(t, "staff", "7777")).toThrow("Wrong code."); // no way around it
    expect(() => auth.unlock(t, "staff", "1234")).not.toThrow(); // the front desk can go on
    expect(() => auth.unlock(t, "owner", "7777", Date.now() + 11 * MIN)).not.toThrow();
  });

  it("asks for the staff code after 12 hours without use, not in the middle of a long day", () => {
    const { auth, login } = setUp();
    const t = login();
    const start = Date.now();
    auth.unlock(t, "staff", "1234", start);
    const hour = 60 * MIN;
    auth.renewStaff(t, start + 11 * hour);
    expect(auth.check(t, start + 20 * hour)).toMatchObject({ staff: true });
    expect(auth.check(t, start + 24 * hour)).toMatchObject({ staff: false });
    auth.renewStaff(t, start + 24 * hour); // too late: needs the code
    expect(auth.check(t, start + 24 * hour)).toMatchObject({ staff: false });
  });
});

describe("moving the manager PIN out of the shared data", () => {
  it("takes the PIN from data saved by the old version, then removes it there", () => {
    const old = { version: 3, state: { ...demoState(), settings: { ...demoState().settings, managerPin: "2580" } }, recentOps: [] };
    fs.writeFileSync(path.join(dir, "pos-state.json"), JSON.stringify(old));
    const store = new SharedState(dir);
    expect(store.legacyPin).toBe("2580");
    expect(store.snapshot().state.settings.managerPin).toBe("");
    expect(fs.readFileSync(path.join(dir, "pos-state.json"), "utf8")).not.toContain("2580");
    const auth = new Auth(dir, store.legacyPin);
    const t = (auth.ensureFirstUser({ POS_ADMIN_PASSWORD: "first-pass-1" }), auth.login("admin", "first-pass-1", "ip"));
    expect(() => auth.unlock(t, "staff", "1234")).toThrow("Wrong code.");
    expect(() => auth.unlock(t, "staff", "2580")).not.toThrow();
    // A restart keeps the moved PIN, even though the shared data no longer has it.
    const again = new Auth(dir, new SharedState(dir).legacyPin);
    expect(() => again.unlock(t, "staff", "2580")).not.toThrow();
  });

  it("creates a first account with a random password when none is set", () => {
    const auth = new Auth(dir);
    const first = auth.ensureFirstUser({})!;
    expect(first).toMatchObject({ username: "admin", generated: true });
    expect(first.password.length).toBeGreaterThanOrEqual(12);
    expect(auth.ensureFirstUser({})).toBeNull();
  });
});

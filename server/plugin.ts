import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Connect, Plugin } from "vite";
import type { PrintDoc } from "../src/domain/printDoc";
import type { PrinterSettings } from "../src/domain/types";
import { Auth, AuthError, type PublicSession } from "./auth";
import { isPhone } from "../src/domain/device";
import { loginPage, phonePage } from "./loginPage";
import {
  checkPrinter, defaultPrintPolicy, listCupsPrinters, PrinterError, PrinterNotAllowedError, printDocument, ServerPrintingOffError,
} from "./printer";
import type { PrintPolicy } from "./printPolicy";
import { BadActionError, SharedState } from "./sharedState";

const MAX_BODY = 50 * 1024 * 1024;
/** Printer requests are a few KB; no need to accept a backup-sized body. */
const MAX_PRINT_BODY = 256 * 1024;

function readBody(req: IncomingMessage, max = MAX_BODY): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new BadActionError("Request too large."));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJson(req: IncomingMessage, maxBody = MAX_BODY): Promise<unknown> {
  const text = await readBody(req, maxBody);
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new BadActionError("Body is not JSON.");
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export const COOKIE = "pos_session";
export const FIRST_LOGIN_FILE = "first-login.txt";

function cookieToken(req: IncomingMessage): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function isHttps(req: IncomingMessage): boolean {
  return (
    process.env.POS_COOKIE_SECURE === "1" ||
    (req.socket as { encrypted?: boolean }).encrypted === true ||
    String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https"
  );
}

function setSessionCookie(req: IncomingMessage, res: ServerResponse, token: string, maxAgeSec: number) {
  const parts = [`${COOKIE}=${encodeURIComponent(token)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

/**
 * The visitor's address, used to limit wrong passwords per address. POS_TRUST_PROXY says which
 * header to believe, so a visitor can't make up an address to get around the limit:
 * - unset: the connection's own address (no proxy in front).
 * - "cloudflare": CF-Connecting-IP, which Cloudflare (and Cloudflare Tunnel) sets and replaces
 *   on every request, whatever the visitor sends.
 * - "1": the LAST X-Forwarded-For entry, the one added by your own proxy (nginx, Caddy).
 *   Earlier entries come from the visitor and can be faked.
 */
export function clientIp(req: IncomingMessage, trust = process.env.POS_TRUST_PROXY): string {
  if (trust === "cloudflare") {
    const cf = String(req.headers["cf-connecting-ip"] ?? "").trim();
    if (cf) return cf;
  } else if (trust === "1") {
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (fwd.length) return fwd[fwd.length - 1];
  }
  return req.socket.remoteAddress ?? "?";
}

/** Only same-site paths, so the login page can't be used to send people elsewhere. */
function safeNext(v: string | null | undefined): string {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") && !v.startsWith("/login") ? v : "/";
}

function redirect(res: ServerResponse, to: string, status = 303) {
  res.statusCode = status;
  res.setHeader("Location", to);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

function html(res: ServerResponse, status: number, body: string) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'");
  res.end(body);
}

/**
 * Sign-in for the whole site, then the /api routes: shared data for all devices,
 * live updates, and receipt printing. Only /login and /api/health work without signing in.
 * `printPolicy` limits which printers the server may reach (see printPolicy.ts).
 */
export function createApi(store: SharedState, auth: Auth, printPolicy: PrintPolicy = defaultPrintPolicy()): Connect.NextHandleFunction {
  const sessionMaxAge = Math.floor((30 * 86_400_000) / 1000);
  const requireManager = (who: PublicSession) => {
    if (!who.manager) throw new AuthError("Enter the manager PIN first.", 403);
  };
  const removeFirstLoginNote = () => fs.rmSync(path.join(auth.dir, FIRST_LOGIN_FILE), { force: true });

  return async (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://x");
    const route = `${req.method} ${url.pathname}`;
    const token = cookieToken(req);
    try {
      // --- Pages that work without signing in -----------------------------------
      if ((route === "GET /login" || route === "POST /login") && isPhone({ userAgent: String(req.headers["user-agent"] ?? "") })) {
        return html(res, 200, phonePage(String(req.headers.host ?? "this address")));
      }
      if (route === "GET /login") {
        if (auth.check(token)) return redirect(res, safeNext(url.searchParams.get("next")));
        return html(res, 200, loginPage({ next: safeNext(url.searchParams.get("next")) }));
      }
      if (route === "POST /login") {
        const form = new URLSearchParams(await readBody(req, 10_000));
        const nextPath = safeNext(form.get("next"));
        try {
          const t = auth.login(form.get("username") ?? "", form.get("password") ?? "", clientIp(req));
          setSessionCookie(req, res, t, sessionMaxAge);
          return redirect(res, nextPath);
        } catch (e) {
          if (!(e instanceof AuthError)) throw e;
          return html(res, e.status, loginPage({ next: nextPath, error: e.message, username: form.get("username") ?? "" }));
        }
      }
      if (route === "POST /logout") {
        if (token) auth.logout(token);
        setSessionCookie(req, res, "", 0);
        return redirect(res, "/login");
      }
      if (route === "GET /api/health") return send(res, 200, { ok: true, app: "pos-unijv", serverPrinting: printPolicy.enabled });

      // --- Everything else needs a signed-in session ------------------------------
      const who = auth.check(token);
      const isApi = url.pathname.startsWith("/api/");
      if (!who) {
        if (isApi) return send(res, 401, { error: "Sign in first.", signIn: "/login" });
        return redirect(res, `/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
      }
      if (!isApi) return next();

      // A page on another site can't send JSON with our cookie (SameSite=Lax + this check).
      if (req.method !== "GET" && !String(req.headers["content-type"] ?? "").startsWith("application/json")) {
        return send(res, 415, { error: "Send JSON." });
      }

      switch (route) {
        case "GET /api/me":
          setSessionCookie(req, res, token!, sessionMaxAge);
          return send(res, 200, who);
        case "POST /api/logout":
          auth.logout(token!);
          setSessionCookie(req, res, "", 0);
          return send(res, 200, { ok: true });
        case "POST /api/me/password": {
          const { current, password } = (await readJson(req)) as { current: string; password: string };
          try {
            auth.verifyPassword(who.username, current, clientIp(req));
          } catch (e) {
            if (e instanceof AuthError && e.status === 401) throw new AuthError("Your current password is wrong.", 403);
            throw e;
          }
          auth.setPassword(who.username, password);
          auth.endSessionsOf(who.username, token); // sign out the account's other devices
          removeFirstLoginNote();
          return send(res, 200, { ok: true });
        }
        case "POST /api/pin/check": {
          const { pin } = (await readJson(req)) as { pin: string };
          auth.unlockManager(token!, pin);
          return send(res, 200, { ok: true });
        }
        case "POST /api/pin": {
          requireManager(who);
          const { pin } = (await readJson(req)) as { pin: string };
          auth.setPin(pin);
          return send(res, 200, { ok: true });
        }
        case "GET /api/users":
          requireManager(who);
          return send(res, 200, auth.listUsers());
        case "POST /api/users": {
          requireManager(who);
          const { username, password } = (await readJson(req)) as { username: string; password: string };
          auth.addUser(username, password);
          return send(res, 200, { ok: true });
        }
        case "POST /api/users/password": {
          requireManager(who);
          const { username, password } = (await readJson(req)) as { username: string; password: string };
          auth.setPassword(username, password);
          auth.endSessionsOf(username, username === who.username ? token : undefined);
          removeFirstLoginNote();
          return send(res, 200, { ok: true });
        }
        case "POST /api/users/remove": {
          requireManager(who);
          const { username } = (await readJson(req)) as { username: string };
          if (username === who.username) throw new AuthError("You can't remove the account you are signed in with.");
          auth.removeUser(username);
          return send(res, 200, { ok: true });
        }
        case "GET /api/state":
          setSessionCookie(req, res, token!, sessionMaxAge);
          return send(res, 200, store.snapshot());
        case "POST /api/action": {
          const body = (await readJson(req)) as { opId: string; action: never };
          return send(res, 200, store.apply(body.opId, body.action));
        }
        case "POST /api/import": {
          const body = (await readJson(req)) as { opId: string; state: never };
          return send(res, 200, { imported: store.importInitial(body.opId, body.state) });
        }
        case "GET /api/events": {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          });
          res.write(`event: hello\ndata: ${JSON.stringify({ version: store.snapshot().version })}\n\n`);
          const unsubscribe = store.subscribe((e) => {
            // Stop streaming to a device whose session was ended (signed out, password changed).
            if (!auth.check(token)) return res.end();
            res.write(`data: ${JSON.stringify(e)}\n\n`);
          });
          const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
          req.on("close", () => {
            clearInterval(ping);
            unsubscribe();
          });
          return;
        }
        case "GET /api/printers":
          return send(res, 200, await listCupsPrinters(printPolicy));
        case "POST /api/printer/check": {
          const { printer } = (await readJson(req, MAX_PRINT_BODY)) as { printer: PrinterSettings };
          return send(res, 200, { ok: true, message: await checkPrinter(printer, printPolicy) });
        }
        case "POST /api/printer/print": {
          const { printer, doc } = (await readJson(req, MAX_PRINT_BODY)) as { printer: PrinterSettings; doc: PrintDoc };
          if (!Array.isArray(doc)) throw new BadActionError("Nothing to print.");
          await printDocument(printer, doc, printPolicy);
          return send(res, 200, { ok: true });
        }
        default:
          return send(res, 404, { error: `No route ${route}` });
      }
    } catch (e) {
      if (e instanceof AuthError) return send(res, e.status, { error: e.message });
      if (e instanceof ServerPrintingOffError) return send(res, 403, { error: e.message, code: "server_printing_off" });
      if (e instanceof PrinterNotAllowedError) return send(res, 403, { error: e.message, code: "printer_not_allowed" });
      if (e instanceof BadActionError || e instanceof PrinterError) return send(res, 400, { error: e.message });
      console.error("[pos-unijv]", route, e);
      return send(res, 500, { error: "Server error. See the server log." });
    }
  };
}

/**
 * Adds the API to `vite` (npm run dev) and `vite preview` (start.sh).
 * Data is saved in POS_DATA_DIR, or ./data next to the app.
 */
export function posServer(): Plugin {
  let api: Connect.NextHandleFunction | undefined;
  const getApi = () => {
    if (!api) {
      const dir = path.resolve(process.env.POS_DATA_DIR || "data");
      const store = new SharedState(dir);
      console.log(`[pos-unijv] Saving salon data in ${store.file}`);
      const auth = new Auth(dir, store.legacyPin);
      const first = auth.ensureFirstUser();
      if (first) {
        const note = path.join(dir, FIRST_LOGIN_FILE);
        if (first.generated) {
          fs.writeFileSync(note, `Username: ${first.username}\nPassword: ${first.password}\n\nChange it after signing in (Settings > Accounts). This file is deleted when you do.\n`, { mode: 0o600 });
          console.log(`[pos-unijv] Created the first account. Username: ${first.username}  Password: ${first.password}`);
          console.log(`[pos-unijv] (also saved in ${note}). Change it after signing in: Settings > Accounts.`);
        } else {
          console.log(`[pos-unijv] Created the first account "${first.username}" from POS_ADMIN_USER / POS_ADMIN_PASSWORD.`);
        }
      }
      const policy = defaultPrintPolicy();
      console.log(policy.enabled
        ? `[pos-unijv] Server printing on: network printers in ${policy.hostsLabel}, ports ${policy.ports.join(",")}` +
          `, CUPS queues: ${policy.cupsNames?.join(",") ?? "any installed"}`
        : "[pos-unijv] Server printing off (POS_SERVER_PRINTING=off): devices use their print dialog");
      api = createApi(store, auth, policy);
    }
    return api;
  };
  return {
    name: "pos-unijv-server",
    configureServer(server) {
      server.middlewares.use((req, res, next) => getApi()(req, res, next));
    },
    configurePreviewServer(server) {
      // Load the data at startup so start.sh shows where it lives (and fails early if it can't).
      const handler = getApi();
      server.middlewares.use(handler);
    },
  };
}

import fs from "node:fs";
import path from "node:path";
import type { Connect, Plugin } from "vite";
import type { PrintDoc } from "../src/domain/printDoc";
import type { PrinterSettings } from "../src/domain/types";
import { actionLevel, type Level } from "../src/domain/access";
import { Auth, AuthError, type PublicSession } from "./auth";
import { isPhone } from "../src/domain/device";
import { loginPage, phonePage } from "./loginPage";
import {
  checkPrinter, defaultPrintPolicy, listCupsPrinters, PrinterError, PrinterNotAllowedError, printDocument, ServerPrintingOffError,
} from "./printer";
import type { PrintPolicy } from "./printPolicy";
import { BadActionError, SharedState } from "./sharedState";
import { createPlatform, ownerAuth } from "./platform";
import { checkPlan, NO_LIMITS, PlanError, type Plan } from "../src/domain/plan";
import { Salons } from "./salons";
import {
  addCookie, backTo, clientIp, cookieToken, html, langOf, MAX_PRINT_BODY, readBody, readJson, redirect, safeNext, send, setSessionCookie,
} from "./http";
import { LANG_COOKIE, LANG_COOKIE_DAYS, parseLang } from "../src/i18n/i18n";

const levelOf = (v: unknown): Level => (v === "owner" ? "owner" : "staff");

export const FIRST_LOGIN_FILE = "first-login.txt";
export { clientIp, COOKIE } from "./http";

/**
 * Sign-in for the whole site, then the /api routes: shared data for all devices,
 * live updates, and receipt printing. Only /login and /api/health work without signing in.
 * `printPolicy` limits which printers the server may reach (see printPolicy.ts).
 * `plan` is what the site owner allows this salon (gift cards, how many customers; see plan.ts).
 */
export function createApi(
  store: SharedState, auth: Auth, printPolicy: PrintPolicy = defaultPrintPolicy(), plan: () => Plan = () => NO_LIMITS,
): Connect.NextHandleFunction {
  const sessionMaxAge = Math.floor((30 * 86_400_000) / 1000);
  const requireOwner = (who: PublicSession) => {
    if (!who.owner) throw new AuthError("Enter the owner code first.", 403);
  };
  const removeFirstLoginNote = () => fs.rmSync(path.join(auth.dir, FIRST_LOGIN_FILE), { force: true });

  return async (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://x");
    const route = `${req.method} ${url.pathname}`;
    const token = cookieToken(req);
    const lang = langOf(req);
    try {
      // --- Pages that work without signing in -----------------------------------
      if (route === "GET /lang") {
        const chosen = parseLang(url.searchParams.get("set"));
        if (chosen) addCookie(req, res, LANG_COOKIE, chosen, LANG_COOKIE_DAYS * 86_400, "/", false);
        return redirect(res, backTo(url.searchParams.get("next")));
      }
      if ((route === "GET /login" || route === "POST /login") && isPhone({ userAgent: String(req.headers["user-agent"] ?? "") })) {
        return html(res, 200, phonePage(String(req.headers.host ?? "this address"), lang));
      }
      if (route === "GET /login") {
        if (auth.check(token)) return redirect(res, safeNext(url.searchParams.get("next")));
        return html(res, 200, loginPage({ next: safeNext(url.searchParams.get("next")), lang }));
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
          return html(res, e.status, loginPage({ next: nextPath, error: e.message, username: form.get("username") ?? "", lang }));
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
          return send(res, 200, { ...who, ownerAccount: auth.ownerAccount(), ownerCodeSet: auth.hasOwnerPin() });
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
          const { pin, level } = (await readJson(req)) as { pin: string; level?: Level };
          auth.unlock(token!, levelOf(level), pin);
          return send(res, 200, { ok: true });
        }
        case "POST /api/pin/lock": {
          const { level } = (await readJson(req)) as { level?: Level };
          auth.lock(token!, levelOf(level));
          return send(res, 200, { ok: true });
        }
        case "POST /api/pin/owner": {
          const { password, pin } = (await readJson(req)) as { password: string; pin: string };
          auth.setOwnerPinWithPassword(token!, password, pin, clientIp(req));
          return send(res, 200, { ok: true });
        }
        case "POST /api/pin": {
          requireOwner(who);
          const { pin, level } = (await readJson(req)) as { pin: string; level?: Level };
          auth.setPin(levelOf(level), pin, token);
          return send(res, 200, { ok: true });
        }
        case "GET /api/users":
          requireOwner(who);
          return send(res, 200, auth.listUsers());
        case "POST /api/users": {
          requireOwner(who);
          const { username, password, pin } = (await readJson(req)) as { username: string; password: string; pin?: string };
          auth.addUser(username, password, String(pin ?? ""));
          return send(res, 200, { ok: true });
        }
        case "POST /api/users/pin": {
          requireOwner(who);
          const { username, pin } = (await readJson(req)) as { username: string; pin: string };
          auth.setUserPin(username, pin, token);
          return send(res, 200, { ok: true });
        }
        case "POST /api/users/password": {
          requireOwner(who);
          const { username, password } = (await readJson(req)) as { username: string; password: string };
          auth.setPassword(username, password);
          auth.endSessionsOf(username, username === who.username ? token : undefined);
          removeFirstLoginNote();
          return send(res, 200, { ok: true });
        }
        case "POST /api/users/remove": {
          requireOwner(who);
          const { username } = (await readJson(req)) as { username: string };
          if (username === who.username) throw new AuthError("You can't remove the account you are signed in with.");
          // Its password is what sets a forgotten owner code, so that must not pass to a staff account.
          if (username === auth.ownerAccount()) throw new AuthError("You can't remove the owner's account.");
          auth.removeUser(username);
          return send(res, 200, { ok: true });
        }
        case "GET /api/plan":
          return send(res, 200, plan());
        case "GET /api/state":
          setSessionCookie(req, res, token!, sessionMaxAge);
          return send(res, 200, store.snapshot());
        case "POST /api/action": {
          const body = (await readJson(req)) as { opId: string; action: never };
          const need = actionLevel(body.action);
          // 400: the device drops the change. A staff refusal is 403 with a code instead: the device
          // keeps the change (it may be a sale) and sends it once someone enters the staff code.
          if (need === "owner" && !who.owner) return send(res, 400, { error: "Enter the owner code first.", code: "owner_code" });
          if (need === "staff" && !who.staff) return send(res, 403, { error: "Enter the staff code first.", code: "staff_code" });
          if (need === "staff") auth.renewStaff(token!);
          return send(res, 200, store.apply(body.opId, checkPlan(store.snapshot().state, body.action, plan())));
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
      if (e instanceof PlanError) return send(res, 400, { error: e.message, code: "plan" });
      if (e instanceof BadActionError || e instanceof PrinterError) return send(res, 400, { error: e.message });
      console.error("[pos-unijv]", route, e);
      return send(res, 500, { error: "Server error. See the server log." });
    }
  };
}

/**
 * Adds the site (introduction page, sign-up, site owner page) and each salon's API to
 * `vite` (npm run dev) and `vite preview` (start.sh). Data is saved in POS_DATA_DIR, or ./data next to the app.
 */
export function posServer(): Plugin {
  let api: Connect.NextHandleFunction | undefined;
  const getApi = () => {
    if (!api) {
      const dir = path.resolve(process.env.POS_DATA_DIR || "data");
      const salons = new Salons(dir);
      console.log(`[pos-unijv] Saving data in ${dir} (salons in ${salons.file})`);
      // A salon that used this server before sign-ups keeps its data and signs in with this salon ID.
      const adopted = salons.adoptSingleSalon((process.env.POS_DEFAULT_SALON || "main").trim().toLowerCase());
      if (adopted) {
        console.log(`[pos-unijv] Your existing salon data is now the salon "${adopted.id}". Sign in with salon ID ${adopted.id}.`);
        const { auth } = salons.open(adopted.id);
        const first = auth.ensureFirstUser();
        if (first) {
          const note = path.join(dir, FIRST_LOGIN_FILE);
          if (first.generated) {
            fs.writeFileSync(note, `Salon ID: ${adopted.id}\nUsername: ${first.username}\nPassword: ${first.password}\n\nChange it after signing in (Settings > Accounts). This file is deleted when you do.\n`, { mode: 0o600 });
            console.log(`[pos-unijv] Created the first account. Salon ID: ${adopted.id}  Username: ${first.username}  Password: ${first.password}`);
          } else {
            console.log(`[pos-unijv] Created the first account "${first.username}" from POS_ADMIN_USER / POS_ADMIN_PASSWORD.`);
          }
        }
      }
      const owner = ownerAuth(dir);
      const policy = defaultPrintPolicy();
      console.log(policy.enabled
        ? `[pos-unijv] Server printing on: network printers in ${policy.hostsLabel}, ports ${policy.ports.join(",")}` +
          `, CUPS queues: ${policy.cupsNames?.join(",") ?? "any installed"}`
        : "[pos-unijv] Server printing off (POS_SERVER_PRINTING=off): devices use their print dialog");
      const signupOpen = process.env.POS_SIGNUP !== "off";
      console.log(`[pos-unijv] Salon sign-ups are ${signupOpen ? "open at /signup" : "closed (POS_SIGNUP=off)"}. ${salons.pendingCount()} waiting for approval at /admin.`);
      api = createPlatform(salons, owner, { printPolicy: policy, signupOpen });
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

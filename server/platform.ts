import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage } from "node:http";
import type { Connect } from "vite";
import { isPhone } from "../src/domain/device";
import { Auth, AuthError, Limiter, MIN_PASSWORD, SESSION_DAYS } from "./auth";
import { addCookie, backTo, clientIp, COOKIE, html, langOf, readBody, readCookie, redirect, safeNext, send } from "./http";
import { LANG_COOKIE, LANG_COOKIE_DAYS, parseLang, translate } from "../src/i18n/i18n";
import { phonePage } from "./loginPage";
import { createApi } from "./plugin";
import { defaultPrintPolicy } from "./printer";
import type { PrintPolicy } from "./printPolicy";
import { planOf, type SalonStatus, Salons } from "./salons";
import {
  type Contact, contactFromEnv, esc, landingPage, ownerLoginPage, ownerPage, salonAdminPage, salonLoginPage, signupDonePage, signupPage,
} from "./sitePages";

/**
 * The whole site, for many salons:
 * - "/" is the introduction page for visitors who aren't signed in, and the app for those who are.
 * - /signup creates a salon with the next salon ID (00001, 00002, …). It waits until the site owner approves it at /admin.
 * - /login asks for the salon ID too. The pos_salon cookie then says which salon's data
 *   and accounts every request uses; the salon's own API (createApi in plugin.ts) does the rest.
 */

export const SALON_COOKIE = "pos_salon";
export const OWNER_COOKIE = "pos_owner";
export const OWNER_LOGIN_FILE = "owner-login.txt";
const SESSION_SEC = SESSION_DAYS * 86_400;
const SIGNUP_FIELDS = ["salonName", "ownerName", "email", "phone", "username"] as const;

export type PlatformOptions = {
  printPolicy?: PrintPolicy;
  /** false closes sign-ups (POS_SIGNUP=off): the page says to contact you instead. */
  signupOpen?: boolean;
  contact?: Contact;
};

const ADMIN_NOTICES: Record<string, string> = {
  approve: "Salon turned on. Let the owner know they can sign in.",
  suspend: "Salon suspended. Its devices are signed out on their next request.",
  reject: "Sign-up turned down.",
};
const SALON_NOTICES: Record<string, string> = {
  limit: "Customer limit saved.",
  "giftcards-on": "Gift cards turned on. The salon sees them the next time a screen loads.",
  "giftcards-off": "Gift cards turned off.",
};
const ACTION_STATUS: Record<string, SalonStatus> = { approve: "active", suspend: "suspended", reject: "rejected" };

/** A form post from another site has an Origin that isn't ours. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin || origin === "null") return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function createPlatform(salons: Salons, owner: Auth, options: PlatformOptions = {}): Connect.NextHandleFunction {
  const printPolicy = options.printPolicy ?? defaultPrintPolicy();
  const signupOpen = options.signupOpen ?? true;
  const contact = options.contact ?? contactFromEnv();
  const apis = new Map<string, Connect.NextHandleFunction>();
  const apiFor = (id: string) => {
    let api = apis.get(id);
    if (!api) {
      const { store, auth } = salons.open(id);
      api = createApi(store, auth, printPolicy, () => ({ ...planOf(salons.get(id) ?? {}), contact }));
      apis.set(id, api);
    }
    return api;
  };
  // GUESS: a salon signs up once; this stops one address from making dozens.
  const signupByIp = new Limiter(5, 60 * 60_000);
  const unknownSalonByIp = new Limiter(30, 15 * 60_000);

  return async (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://x");
    const route = `${req.method} ${url.pathname}`;
    const phone = isPhone({ userAgent: String(req.headers["user-agent"] ?? "") });
    const lang = langOf(req);
    try {
      // --- Language: English / Tiếng Việt, remembered on this device -----------------
      if (route === "GET /lang") {
        const chosen = parseLang(url.searchParams.get("set"));
        if (chosen) addCookie(req, res, LANG_COOKIE, chosen, LANG_COOKIE_DAYS * 86_400, "/", false);
        return redirect(res, backTo(url.searchParams.get("next")));
      }

      const salonId = readCookie(req, SALON_COOKIE);
      const record = salons.get(salonId);
      const active = record?.status === "active" ? record : undefined;
      const token = readCookie(req, COOKIE);
      const who = active && token ? salons.open(active.id).auth.check(token) : null;

      // --- Site owner ---------------------------------------------------------------
      if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
        const ownerToken = readCookie(req, OWNER_COOKIE);
        const me = owner.check(ownerToken);
        if (req.method === "POST" && !sameOrigin(req)) return send(res, 403, { error: "Wrong origin." });
        if (route === "POST /admin/login") {
          const form = new URLSearchParams(await readBody(req, 10_000));
          try {
            const t = owner.login(form.get("username") ?? "", form.get("password") ?? "", clientIp(req));
            addCookie(req, res, OWNER_COOKIE, t, SESSION_SEC, "/admin");
            return redirect(res, "/admin");
          } catch (e) {
            if (!(e instanceof AuthError)) throw e;
            return html(res, e.status, ownerLoginPage({ error: e.message, username: form.get("username") ?? "", lang }));
          }
        }
        if (route === "POST /admin/logout") {
          if (ownerToken) owner.logout(ownerToken);
          addCookie(req, res, OWNER_COOKIE, "", 0, "/admin");
          return redirect(res, "/admin");
        }
        if (!me) {
          if (route === "GET /admin") return html(res, 200, ownerLoginPage({ lang }));
          return redirect(res, "/admin");
        }
        const customerCount = (id: string) => {
          try {
            return salons.open(id).store.snapshot().state.customers.length;
          } catch {
            return undefined;
          }
        };
        const salonPage = (id: string, status: number, extra: { notice?: string; error?: string } = {}) => {
          const salon = salons.get(id);
          if (!salon) return redirect(res, "/admin");
          const { auth } = salons.open(salon.id);
          return html(res, status, salonAdminPage({
            salon, owner: me.username, customers: customerCount(salon.id) ?? 0, accounts: auth.listUsers(), lang, ...extra,
          }));
        };
        if (route === "GET /admin") {
          const notice = ADMIN_NOTICES[url.searchParams.get("done") ?? ""];
          const list = salons.list();
          const counts = Object.fromEntries(list.map((s) => [s.id, customerCount(s.id) ?? 0]));
          return html(res, 200, ownerPage({ salons: list, owner: me.username, notice, signupOpen, counts, lang }));
        }
        if (route === "GET /admin/salon") {
          const done = SALON_NOTICES[url.searchParams.get("done") ?? ""];
          return salonPage(url.searchParams.get("id") ?? "", 200, { notice: done && esc(translate(lang, done)) });
        }
        if (route === "POST /admin/salon/plan" || route === "POST /admin/salon/giftcards") {
          const form = new URLSearchParams(await readBody(req, 10_000));
          const id = form.get("id") ?? "";
          let done: string;
          if (route === "POST /admin/salon/plan") {
            const changed = salons.setPlan(id, { customerLimit: Number(form.get("customerLimit")) });
            console.log(`[pos-unijv] Salon "${changed.id}" customer limit is now ${changed.customerLimit} (by ${me.username}).`);
            done = "limit";
          } else {
            const on = form.get("on") === "1";
            const changed = salons.setPlan(id, { giftCards: on });
            console.log(`[pos-unijv] Salon "${changed.id}" gift cards ${on ? "on" : "off"} (by ${me.username}).`);
            done = on ? "giftcards-on" : "giftcards-off";
          }
          return redirect(res, `/admin/salon?id=${encodeURIComponent(id)}&done=${done}`);
        }
        if (route === "POST /admin/salon/password") {
          const form = new URLSearchParams(await readBody(req, 10_000));
          const id = form.get("id") ?? "";
          const salon = salons.get(id);
          if (!salon) return redirect(res, "/admin");
          const username = form.get("username") ?? "";
          const typed = (form.get("password") ?? "").trim();
          const password = typed || crypto.randomBytes(8).toString("base64url");
          const { auth } = salons.open(salon.id);
          try {
            auth.setPassword(username, password);
          } catch (e) {
            if (!(e instanceof AuthError)) throw e;
            return salonPage(salon.id, e.status, { error: e.message });
          }
          auth.endSessionsOf(username);
          console.log(`[pos-unijv] Password reset for "${username}" at salon "${salon.id}" (by ${me.username}).`);
          // Shown once on this page, never put in a link.
          return salonPage(salon.id, 200, {
            notice: translate(lang, "New password for {user}: {password}. Give it to them; they can change it in Settings > Accounts.", {
              user: `<b>${esc(username)}</b>`, password: `<span class="new-pass">${esc(password)}</span>`,
            }),
          });
        }
        if (route === "POST /admin/salons") {
          const form = new URLSearchParams(await readBody(req, 10_000));
          const action = form.get("action") ?? "";
          const status = ACTION_STATUS[action];
          if (!status) throw new AuthError("Unknown action.");
          const changed = salons.setStatus(form.get("id") ?? "", status);
          console.log(`[pos-unijv] Salon "${changed.id}" is now ${status} (by ${me.username}).`);
          return redirect(res, `/admin?done=${action}`);
        }
        return send(res, 404, { error: `No route ${route}` });
      }

      // --- Public pages ---------------------------------------------------------------
      if (route === "GET /api/health") return send(res, 200, { ok: true, app: "pos-unijv", serverPrinting: printPolicy.enabled });
      if ((route === "GET /" || route === "GET /index.html") && !who && !url.searchParams.has("kiosk")) {
        return html(res, 200, landingPage({ signupOpen, contact, lang }));
      }
      if (route === "GET /signup") {
        if (!signupOpen) return redirect(res, "/", 302);
        return html(res, 200, signupPage({ lang }));
      }
      if (route === "POST /signup") {
        if (!signupOpen) return redirect(res, "/");
        if (!sameOrigin(req)) return send(res, 403, { error: "Wrong origin." });
        const form = new URLSearchParams(await readBody(req, 20_000));
        const values = Object.fromEntries(SIGNUP_FIELDS.map((k) => [k, form.get(k) ?? ""]));
        const ip = clientIp(req);
        // A hidden field only robots fill in: pretend it worked, keep nothing.
        if (form.get("website")) return html(res, 200, signupDonePage({ name: values.salonName, id: "00000", username: values.username, email: values.email }, contact, lang));
        try {
          if (signupByIp.blocked(ip)) throw new AuthError("Too many sign-ups from this address. Try again in an hour.", 429);
          const created = salons.signUp({ ...values, password: form.get("password") ?? "", pin: form.get("pin") ?? "", staffPin: form.get("staffPin") ?? "" } as never);
          signupByIp.fail(ip);
          console.log(`[pos-unijv] New salon sign-up "${created.id}" (${created.name}, ${created.email}). Approve it at /admin.`);
          return html(res, 200, signupDonePage(created, contact, lang));
        } catch (e) {
          if (!(e instanceof AuthError)) throw e;
          return html(res, e.status, signupPage({ values, error: e.message, lang }));
        }
      }

      if ((route === "GET /login" || route === "POST /login") && phone) {
        return html(res, 200, phonePage(String(req.headers.host ?? "this address"), lang));
      }
      if (route === "GET /login") {
        const nextPath = safeNext(url.searchParams.get("next"));
        if (who) return redirect(res, nextPath);
        return html(res, 200, salonLoginPage({ next: nextPath, salonId: record?.id ?? "", signupOpen, lang }));
      }
      if (route === "POST /login") {
        const form = new URLSearchParams(await readBody(req, 10_000));
        const nextPath = safeNext(form.get("next"));
        const salonInput = (form.get("salon") ?? "").trim().toLowerCase();
        const username = form.get("username") ?? "";
        const again = (status: number, error?: string, notice?: string) =>
          html(res, status, salonLoginPage({ next: nextPath, error, notice, salonId: salonInput, username, signupOpen, lang }));
        const ip = clientIp(req);
        const target = salons.get(salonInput);
        if (!target) {
          if (unknownSalonByIp.blocked(ip)) return again(429, "Too many wrong tries. Wait 15 minutes, then try again.");
          unknownSalonByIp.fail(ip);
          return again(401, "Wrong salon ID, username or password.");
        }
        const { auth } = salons.open(target.id);
        let t: string;
        try {
          t = auth.login(username, form.get("password") ?? "", ip);
        } catch (e) {
          if (!(e instanceof AuthError)) throw e;
          return again(e.status, e.status === 401 ? "Wrong salon ID, username or password." : e.message);
        }
        // Only now, with the right password, say why a salon that isn't on can't sign in.
        if (target.status !== "active") {
          auth.logout(t);
          return again(403, undefined, target.status === "pending"
            ? translate(lang, "Your salon is waiting for approval. If you haven't yet, send a screenshot of your sign-up page to {email} or text it to {phone}.", contact)
            : translate(lang, "This salon is switched off. Contact us at {email} or {phone}.", contact));
        }
        addCookie(req, res, SALON_COOKIE, target.id, 400 * 86_400);
        addCookie(req, res, COOKIE, t, SESSION_SEC);
        return redirect(res, nextPath);
      }
      if (route === "POST /logout") {
        if (active && token) salons.open(active.id).auth.logout(token);
        addCookie(req, res, COOKIE, "", 0);
        return redirect(res, "/login");
      }

      // --- Everything else belongs to the signed-in salon -----------------------------------
      if (!active) {
        if (url.pathname.startsWith("/api/")) return send(res, 401, { error: "Sign in first.", signIn: "/login" });
        return redirect(res, `/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
      }
      return apiFor(active.id)(req, res, next);
    } catch (e) {
      if (e instanceof AuthError) return send(res, e.status, { error: e.message });
      console.error("[pos-unijv]", route, e);
      return send(res, 500, { error: "Server error. See the server log." });
    }
  };
}

/**
 * The site owner's account, in POS_DATA_DIR/platform/.
 * When POS_OWNER_USER / POS_OWNER_PASSWORD are set, they win on every start: that account gets
 * that password, and any other owner account (like the first "owner" made with a random password)
 * is removed. When they aren't set, a random password is made once and saved in
 * platform/owner-login.txt.
 */
export function ownerAuth(root: string, env: NodeJS.ProcessEnv = process.env): Auth {
  const dir = path.join(root, "platform");
  const note = path.join(dir, OWNER_LOGIN_FILE);
  const owner = new Auth(dir);
  const wantUser = (env.POS_OWNER_USER || "owner").trim().toLowerCase();
  const wantPassword = env.POS_OWNER_PASSWORD;

  if (wantPassword && owner.hasUsers()) {
    const users = owner.listUsers();
    const has = users.some((u) => u.username === wantUser);
    if (has && users.length === 1) {
      try {
        owner.verifyPassword(wantUser, wantPassword, "startup");
        return owner; // already set: keep everyone signed in
      } catch {
        // the password in pos.env changed: set it below
      }
    }
    if (wantPassword.length < MIN_PASSWORD) {
      console.error(`[pos-unijv] POS_OWNER_PASSWORD in pos.env is too short (at least ${MIN_PASSWORD} characters). Keeping the old /admin sign-in.`);
      return owner;
    }
    if (has) owner.setPassword(wantUser, wantPassword);
    else owner.addUser(wantUser, wantPassword);
    for (const u of owner.listUsers()) if (u.username !== wantUser) owner.removeUser(u.username);
    owner.endSessionsOf(wantUser); // sign out everywhere, so only the new password works
    fs.rmSync(note, { force: true });
    console.log(`[pos-unijv] Site owner sign-in for /admin set from pos.env: username "${wantUser}".`);
    return owner;
  }

  const first = owner.ensureFirstUser({ POS_ADMIN_USER: wantUser, POS_ADMIN_PASSWORD: wantPassword });
  if (first?.generated) {
    fs.writeFileSync(note, `Site owner sign-in at /admin\nUsername: ${first.username}\nPassword: ${first.password}\n`, { mode: 0o600 });
    console.log(`[pos-unijv] Created the site owner account for /admin. Username: ${first.username}  Password: ${first.password}`);
    console.log(`[pos-unijv] (also saved in ${note}). To choose your own, set POS_OWNER_USER and POS_OWNER_PASSWORD in pos.env and restart.`);
  } else if (first) {
    console.log(`[pos-unijv] Created the site owner account "${first.username}" from POS_OWNER_USER / POS_OWNER_PASSWORD.`);
  }
  return owner;
}

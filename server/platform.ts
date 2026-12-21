import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage } from "node:http";
import type { Connect } from "vite";
import { isPhone } from "../src/domain/device";
import { Auth, AuthError, Limiter, MIN_PASSWORD, SESSION_DAYS } from "./auth";
import { addCookie, clientIp, COOKIE, html, readBody, readCookie, redirect, safeNext, send } from "./http";
import { phonePage } from "./loginPage";
import { createApi } from "./plugin";
import { defaultPrintPolicy } from "./printer";
import type { PrintPolicy } from "./printPolicy";
import type { SignupNotifier } from "./notify";
import { type SalonRecord, type SalonStatus, Salons } from "./salons";
import {
  type Contact, contactFromEnv, landingPage, ownerLoginPage, ownerPage, salonLoginPage, signupDonePage, signupPage,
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
  /** Emails you about each new sign-up (see notify.ts). A failure is only logged. */
  notifySignup?: SignupNotifier | null;
  /** Shown on /admin: where sign-up emails go, or null when they are off. */
  notifyTo?: string | null;
};

const ADMIN_NOTICES: Record<string, string> = {
  approve: "Salon turned on. Let the owner know they can sign in.",
  suspend: "Salon suspended. Its devices are signed out on their next request.",
  reject: "Sign-up turned down.",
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
  const notifySignup = options.notifySignup ?? null;
  const notifyTo = notifySignup ? options.notifyTo ?? "you" : null;
  const apis = new Map<string, Connect.NextHandleFunction>();
  const apiFor = (id: string) => {
    let api = apis.get(id);
    if (!api) {
      const { store, auth } = salons.open(id);
      api = createApi(store, auth, printPolicy);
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
    try {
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
            return html(res, e.status, ownerLoginPage({ error: e.message, username: form.get("username") ?? "" }));
          }
        }
        if (route === "POST /admin/logout") {
          if (ownerToken) owner.logout(ownerToken);
          addCookie(req, res, OWNER_COOKIE, "", 0, "/admin");
          return redirect(res, "/admin");
        }
        if (!me) {
          if (route === "GET /admin") return html(res, 200, ownerLoginPage({}));
          return redirect(res, "/admin");
        }
        if (route === "GET /admin") {
          const done = url.searchParams.get("done") ?? "";
          const notice = ADMIN_NOTICES[done] ?? (done === "test-email" ? `Test email sent to ${notifyTo}. Check your inbox (and spam).` : undefined);
          const error = url.searchParams.get("error") ?? undefined;
          return html(res, 200, ownerPage({ salons: salons.list(), owner: me.username, notice, error, signupOpen, notifyTo }));
        }
        if (route === "POST /admin/test-email") {
          if (!notifySignup) return redirect(res, "/admin");
          const sample: SalonRecord = {
            id: "00000", name: "Test Salon (not real)", ownerName: "Test Owner", email: "test@example.com", phone: "",
            username: "test", status: "pending", createdAt: new Date().toISOString(), dir: "",
          };
          try {
            await notifySignup(sample);
            return redirect(res, "/admin?done=test-email");
          } catch (e) {
            console.error(`[pos-unijv] Test email failed: ${(e as Error).message}`);
            return redirect(res, `/admin?error=${encodeURIComponent(`The test email failed: ${(e as Error).message}`.slice(0, 300))}`);
          }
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
        return html(res, 200, landingPage({ signupOpen, contact }));
      }
      if (route === "GET /signup") {
        if (!signupOpen) return redirect(res, "/", 302);
        return html(res, 200, signupPage({}));
      }
      if (route === "POST /signup") {
        if (!signupOpen) return redirect(res, "/");
        if (!sameOrigin(req)) return send(res, 403, { error: "Wrong origin." });
        const form = new URLSearchParams(await readBody(req, 20_000));
        const values = Object.fromEntries(SIGNUP_FIELDS.map((k) => [k, form.get(k) ?? ""]));
        const ip = clientIp(req);
        // A hidden field only robots fill in: pretend it worked, keep nothing.
        if (form.get("website")) return html(res, 200, signupDonePage({ name: values.salonName, id: "00000", username: values.username, email: values.email }));
        try {
          if (signupByIp.blocked(ip)) throw new AuthError("Too many sign-ups from this address. Try again in an hour.", 429);
          const created = salons.signUp({ ...values, password: form.get("password") ?? "", pin: form.get("pin") ?? "" } as never);
          signupByIp.fail(ip);
          console.log(`[pos-unijv] New salon sign-up "${created.id}" (${created.name}, ${created.email}). Approve it at /admin.`);
          // Don't make the salon wait for the email, and never fail the sign-up over it.
          if (notifySignup) {
            notifySignup(created).then(
              () => console.log(`[pos-unijv] Emailed ${notifyTo} about sign-up "${created.id}".`),
              (e: Error) => console.error(`[pos-unijv] Could not email about sign-up "${created.id}": ${e.message}`),
            );
          }
          return html(res, 200, signupDonePage(created));
        } catch (e) {
          if (!(e instanceof AuthError)) throw e;
          return html(res, e.status, signupPage({ values, error: e.message }));
        }
      }

      if ((route === "GET /login" || route === "POST /login") && phone) {
        return html(res, 200, phonePage(String(req.headers.host ?? "this address")));
      }
      if (route === "GET /login") {
        const nextPath = safeNext(url.searchParams.get("next"));
        if (who) return redirect(res, nextPath);
        return html(res, 200, salonLoginPage({ next: nextPath, salonId: record?.id ?? "", signupOpen }));
      }
      if (route === "POST /login") {
        const form = new URLSearchParams(await readBody(req, 10_000));
        const nextPath = safeNext(form.get("next"));
        const salonInput = (form.get("salon") ?? "").trim().toLowerCase();
        const username = form.get("username") ?? "";
        const again = (status: number, error?: string, notice?: string) =>
          html(res, status, salonLoginPage({ next: nextPath, error, notice, salonId: salonInput, username, signupOpen }));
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
            ? "Your salon is waiting for approval. We will email you when it is turned on."
            : `This salon is switched off. Contact us at ${contact.email} or ${contact.phone}.`);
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

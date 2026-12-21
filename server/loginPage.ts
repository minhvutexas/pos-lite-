import { PHONE_GATE_CSS, PHONE_GATE_TEXT, PHONE_GATE_TITLE } from "../src/ui/phoneGateStyle";
import { LANG_NAMES, translate, type Lang } from "../src/i18n/i18n";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const ICON =
  "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Crect width=%2232%22 height=%2232%22 rx=%228%22 fill=%22%237c3aed%22/%3E%3Ctext x=%2216%22 y=%2223%22 font-size=%2220%22 font-family=%22Arial%22 font-weight=%22bold%22 fill=%22white%22 text-anchor=%22middle%22%3EU%3C/text%3E%3C/svg%3E";

/**
 * The sign-in page. It is plain HTML served by the server, so nothing of the app
 * (code or salon data) reaches a browser that hasn't signed in.
 */
export function loginPage({ next, error, username = "", lang = "en" }: { next: string; error?: string; username?: string; lang?: Lang }): string {
  const t = (s: string) => translate(lang, s);
  const other: Lang = lang === "vi" ? "en" : "vi";
  const here = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="robots" content="noindex" />
<link rel="icon" href="${ICON}" />
<title>${t("Sign in")} · POS UniJV</title>
<style>
  :root { font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; color: #1d1a26; background: #f4f2f8; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; }
  form { width: 100%; max-width: 360px; background: #fff; border-radius: 12px; padding: 28px 24px;
    box-shadow: 0 1px 2px rgb(30 21 48 / 0.06), 0 4px 16px rgb(30 21 48 / 0.06); }
  .brand { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; }
  .logo { width: 36px; height: 36px; border-radius: 10px; background: #7c3aed; color: #fff; display: grid; place-items: center; font-weight: 700; }
  h1 { font-size: 1.25rem; margin: 0; }
  label { display: block; font-size: 0.9rem; color: #6b6578; margin-bottom: 14px; }
  input { display: block; width: 100%; margin-top: 6px; font: inherit; padding: 0.6rem 0.75rem; min-height: 44px;
    border: 1px solid #e5e1ee; border-radius: 10px; color: #1d1a26; }
  input:focus { outline: 2px solid #7c3aed; outline-offset: 1px; border-color: transparent; }
  button { width: 100%; min-height: 44px; font: inherit; font-weight: 600; border: 0; border-radius: 10px;
    background: #7c3aed; color: #fff; cursor: pointer; margin-top: 6px; }
  button:focus-visible { outline: 2px solid #1d1a26; outline-offset: 2px; }
  .lang { display: block; text-align: center; margin-top: 16px; font-size: 0.9rem; color: #6b6578; }
  .error { background: #fef2f2; color: #b91c1c; border-radius: 8px; padding: 10px 12px; font-size: 0.9rem; margin: 0 0 14px; }
</style>
</head>
<body>
<form method="post" action="/login">
  <div class="brand"><span class="logo">U</span><h1>${t("Sign in to POS UniJV")}</h1></div>
  ${error ? `<p class="error" role="alert">${esc(t(error))}</p>` : ""}
  <input type="hidden" name="next" value="${esc(next)}" />
  <label>${t("Username")}<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(username)}" ${username ? "" : "autofocus"} /></label>
  <label>${t("Password")}<input name="password" type="password" autocomplete="current-password" required ${username ? "autofocus" : ""} /></label>
  <button type="submit">${t("Sign in")}</button>
  <a class="lang" href="/lang?set=${other}&amp;next=${encodeURIComponent(here)}" lang="${other}">🌐 ${LANG_NAMES[other]}</a>
</form>
</body>
</html>`;
}

/** What a phone gets instead of the sign-in form: the app is for a PC or a tablet. */
export function phonePage(host: string, lang: Lang = "en"): string {
  const t = (s: string) => translate(lang, s);
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="robots" content="noindex" />
<link rel="icon" href="${ICON}" />
<title>${t("Use a tablet or computer")} · POS UniJV</title>
<style>body { margin: 0; } ${PHONE_GATE_CSS}</style>
</head>
<body>
<main class="phone-gate">
  <div class="phone-gate-device" aria-hidden="true"><span class="phone-gate-rail"></span></div>
  <h1>${esc(t(PHONE_GATE_TITLE))}</h1>
  <p>${esc(t(PHONE_GATE_TEXT))}</p>
  <p class="phone-gate-address">${t("Go to")} <b>${esc(host)}</b></p>
</main>
</body>
</html>`;
}

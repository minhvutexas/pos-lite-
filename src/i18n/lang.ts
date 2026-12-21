import { LANG_COOKIE, LANG_COOKIE_DAYS, localeOf, pickLang, translate, type Lang, type Vars } from "./i18n";

/**
 * This device's language, for the app. Read once when the page loads; changing it saves the
 * choice (a cookie the server's pages read too, plus localStorage) and reloads the page.
 */
function savedLang(): string | undefined {
  const m = /(?:^|;\s*)pos_lang=([^;]*)/.exec(document.cookie);
  if (m) return m[1];
  try {
    return localStorage.getItem(LANG_COOKIE) ?? undefined;
  } catch {
    return undefined;
  }
}

const current: Lang = pickLang(savedLang(), navigator.languages?.length ? navigator.languages : [navigator.language]);
document.documentElement.lang = current;

export const lang = (): Lang => current;
export const locale = (): string => localeOf(current);

export function t(text: string, vars?: Vars): string {
  return translate(current, text, vars);
}

/** Saves the language for this device and reloads, so every screen redraws in it. */
export function setLang(l: Lang) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${LANG_COOKIE}=${l}; Path=/; Max-Age=${LANG_COOKIE_DAYS * 86_400}; SameSite=Lax${secure}`;
  try {
    localStorage.setItem(LANG_COOKIE, l);
  } catch {
    // private mode: the cookie is enough
  }
  if (l !== current) location.reload();
}

/** New tickets are named "Walk-in" in the data; show that in this device's language. */
export function customerLabel(name: string): string {
  return name === "Walk-in" ? t("Walk-in") : name;
}

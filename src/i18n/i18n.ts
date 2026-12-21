import { VI } from "./vi";

/**
 * English / Vietnamese. The English text is the key: translate(lang, "Sign in") gives
 * "Đăng nhập" in Vietnamese, and text with no Vietnamese yet stays in English.
 * Used by the app and by the server's plain HTML pages, so both read the same choice.
 */
export type Lang = "en" | "vi";

/** Each device's choice. Not HttpOnly: the app reads it too. */
export const LANG_COOKIE = "pos_lang";
export const LANG_COOKIE_DAYS = 400;

export const LANG_NAMES: Record<Lang, string> = { en: "English", vi: "Tiếng Việt" };

export function parseLang(v: string | null | undefined): Lang | undefined {
  return v === "en" || v === "vi" ? v : undefined;
}

/** The saved choice wins; with none, a browser set to Vietnamese gets Vietnamese. */
export function pickLang(saved: string | null | undefined, browserLangs: string | readonly string[] | undefined): Lang {
  const chosen = parseLang(saved);
  if (chosen) return chosen;
  const list = typeof browserLangs === "string" ? browserLangs.split(",") : browserLangs ?? [];
  const first = (list[0] ?? "").trim().toLowerCase();
  return first.startsWith("vi") ? "vi" : "en";
}

export type Vars = Record<string, string | number>;

export function translate(lang: Lang, text: string, vars?: Vars): string {
  const s = lang === "vi" ? VI[text] ?? text : text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** For dates and times. Money stays in US dollars ($45.00) in both languages. */
export function localeOf(lang: Lang): string {
  return lang === "vi" ? "vi-VN" : "en-US";
}

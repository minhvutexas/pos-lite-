import type { IncomingMessage, ServerResponse } from "node:http";
import { BadActionError } from "./sharedState";
import { LANG_COOKIE, pickLang, type Lang } from "../src/i18n/i18n";

/** Small HTTP helpers shared by the salon API (plugin.ts) and the site around it (platform.ts). */

export const MAX_BODY = 50 * 1024 * 1024;
/** Printer requests are a few KB; no need to accept a backup-sized body. */
export const MAX_PRINT_BODY = 256 * 1024;

export function readBody(req: IncomingMessage, max = MAX_BODY): Promise<string> {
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

export async function readJson(req: IncomingMessage, maxBody = MAX_BODY): Promise<unknown> {
  const text = await readBody(req, maxBody);
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new BadActionError("Body is not JSON.");
  }
}

export function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export const COOKIE = "pos_session";

export function cookieToken(req: IncomingMessage): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export function isHttps(req: IncomingMessage): boolean {
  return (
    process.env.POS_COOKIE_SECURE === "1" ||
    (req.socket as { encrypted?: boolean }).encrypted === true ||
    String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https"
  );
}

export function setSessionCookie(req: IncomingMessage, res: ServerResponse, token: string, maxAgeSec: number) {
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
export function safeNext(v: string | null | undefined): string {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") && !v.startsWith("/login") ? v : "/";
}

export function redirect(res: ServerResponse, to: string, status = 303) {
  res.statusCode = status;
  res.setHeader("Location", to);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

export function html(res: ServerResponse, status: number, body: string) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'");
  res.end(body);
}


/** Reads one cookie by name. */
export function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) {
      try {
        return decodeURIComponent(v.join("="));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Adds a Set-Cookie header (keeps any set before it). HttpOnly (unless told not to), SameSite=Lax, Secure on HTTPS. */
export function addCookie(req: IncomingMessage, res: ServerResponse, name: string, value: string, maxAgeSec: number, cookiePath = "/", httpOnly = true) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${cookiePath}`, ...(httpOnly ? ["HttpOnly"] : []), "SameSite=Lax", `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push("Secure");
  const prev = res.getHeader("Set-Cookie");
  const list = prev === undefined ? [] : Array.isArray(prev) ? prev.map(String) : [String(prev)];
  res.setHeader("Set-Cookie", [...list, parts.join("; ")]);
}

/** This device's language: its pos_lang cookie, else the browser's own language. */
export function langOf(req: IncomingMessage): Lang {
  return pickLang(readCookie(req, LANG_COOKIE), String(req.headers["accept-language"] ?? ""));
}

/** A same-site path to go back to after switching language (the sign-in page is fine here). */
export function backTo(v: string | null | undefined): string {
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "/";
}

import nodemailer from "nodemailer";
import type { SalonRecord } from "./salons";

/**
 * Emails the site owner when a salon signs up, through any SMTP mailbox (Gmail / Google
 * Workspace with an app password, Outlook, your host's mail server…). Set in pos.env:
 *
 *   POS_NOTIFY_EMAIL   where to send it (you)
 *   POS_SMTP_HOST      e.g. smtp.gmail.com
 *   POS_SMTP_PORT      465 (SSL, default) or 587 (STARTTLS)
 *   POS_SMTP_USER      the mailbox that sends it
 *   POS_SMTP_PASS      its password or app password
 *   POS_SMTP_FROM      optional, defaults to POS_SMTP_USER
 *
 * A failed send is only logged: it never stops a salon from signing up.
 */

export type SignupNotifier = (salon: SalonRecord) => Promise<void>;

export type MailSettings = {
  to: string;
  from: string;
  host: string;
  port: number;
  user: string;
  pass: string;
  publicUrl: string;
};

/** The settings from pos.env, or null (with the reason) when email isn't set up. */
export function mailSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): { settings: MailSettings | null; problem?: string } {
  const to = (env.POS_NOTIFY_EMAIL ?? "").trim();
  if (!to) return { settings: null };
  const host = (env.POS_SMTP_HOST ?? "").trim();
  const user = (env.POS_SMTP_USER ?? "").trim();
  // Google shows app passwords in groups of 4 with spaces; they work with or without them.
  const pass = (env.POS_SMTP_PASS ?? "").replace(/\s+/g, "");
  const missing = [!host && "POS_SMTP_HOST", !user && "POS_SMTP_USER", !pass && "POS_SMTP_PASS"].filter(Boolean);
  if (missing.length) return { settings: null, problem: `POS_NOTIFY_EMAIL is set, but ${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} missing in pos.env` };
  return {
    settings: {
      to, host, user, pass,
      port: Number(env.POS_SMTP_PORT) || 465,
      from: (env.POS_SMTP_FROM ?? "").trim() || user,
      publicUrl: (env.POS_PUBLIC_URL ?? "").trim().replace(/\/+$/, ""),
    },
  };
}

/** The email about one sign-up. Plain text, so it reads the same in every mail app. */
export function signupEmail(salon: SalonRecord, publicUrl = ""): { subject: string; text: string } {
  const admin = publicUrl ? `${publicUrl}/admin` : "/admin on your POS site";
  return {
    subject: `New salon sign-up: ${salon.name} (${salon.id})`,
    text: [
      "A new salon signed up for POS UniJV and is waiting for your approval.",
      "",
      `Salon:     ${salon.name}`,
      `Salon ID:  ${salon.id}`,
      `Owner:     ${salon.ownerName}`,
      `Email:     ${salon.email}`,
      `Phone:     ${salon.phone || "(none)"}`,
      `Username:  ${salon.username}`,
      `Signed up: ${new Date(salon.createdAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`,
      "",
      `Approve or turn it down: ${admin}`,
    ].join("\n"),
  };
}

export function smtpNotifier(s: MailSettings): SignupNotifier {
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.port === 465,
    auth: { user: s.user, pass: s.pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  return async (salon) => {
    const { subject, text } = signupEmail(salon, s.publicUrl);
    await transport.sendMail({ from: `POS UniJV <${s.from}>`, to: s.to, replyTo: salon.email, subject, text });
  };
}

/** The notifier set up in pos.env, or null. Says in the log what it will do. */
export function notifierFromEnv(env: NodeJS.ProcessEnv = process.env): SignupNotifier | null {
  const { settings, problem } = mailSettingsFromEnv(env);
  if (problem) console.error(`[pos-unijv] Sign-up emails are off: ${problem}.`);
  if (!settings) return null;
  console.log(`[pos-unijv] Sign-up emails go to ${settings.to} through ${settings.host}:${settings.port} as ${settings.user}.`);
  return smtpNotifier(settings);
}

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pickLang, translate } from "./i18n";
import { VI } from "./vi";

const root = path.resolve(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(e.name) && !e.name.includes(".test.") ? [p] : [];
  });
}

/** Every text the code translates directly: t("…"), rt("…"), st("…") and translate(lang, "…"). */
function translatedTexts(): string[] {
  const call = /(?:\b(?:t|rt|st)\(|translate\(\s*[\w.]+\s*,\s*)"((?:[^"\\]|\\.)*)"/g;
  const out = new Set<string>();
  for (const f of [...sourceFiles(path.join(root, "src")), ...sourceFiles(path.join(root, "server"))]) {
    for (const m of fs.readFileSync(f, "utf8").matchAll(call)) out.add(JSON.parse(`"${m[1]}"`));
  }
  return [...out];
}

/** Texts that reach t() through a table or a thrown error. */
const INDIRECT = [
  // tables
  "Payroll", "Cash", "Check", "Other",
  "Salon & checkout", "Receipt printer", "Services", "Technicians", "Accounts", "Backup & data",
  "This device's print dialog", "Network printer (IP address)", "Printer on the server (USB)",
  "Sold", "Reload", "Redeemed", "Refund", "Gift card",
  "Waiting", "On", "Suspended", "Turned down", "Approve", "Turn down", "Suspend", "Turn back on",
  "Salon turned on. Let the owner know they can sign in.", "No new sign-ups.", "No salons yet.",
  "Reloaded {code} for {amount} ({method}).", "Sold {code} for {amount} ({method}).",
  "Open POS UniJV on a tablet or computer",
  "Customer limit saved.", "Gift cards turned on. The salon sees them the next time a screen loads.", "Gift cards turned off.",
  // errors shown to people
  "Ticket is not open.", "Add at least one service.", "Assign a technician to every service.",
  "Customer does not have enough points.", "Rewards are turned off.", "Payments must equal the total.",
  "Wrong salon ID, username or password.", "Enter your salon's name.", "Enter your name.",
  "The password needs at least 8 characters.", "The owner code must be 4–8 digits.", "The staff code must be 4–8 digits.",
  "Wrong username or password.", "Too many wrong tries. Wait 15 minutes, then try again.",
  "Someone already uses that code. Pick another one.", "That is already the owner code or the staff code. Pick another one.",
  "Wrong code.", "Too many wrong codes. Wait 10 minutes.", "The code must be 4–8 digits.", "Enter the owner code first.",
  "Enter the staff code first.", "Choose an owner code first.", "That password is wrong.", "You can't remove the owner's account.",
  "The owner code and the staff code must be different.", "Can't reach the POS server.",
];

describe("Vietnamese", () => {
  it("has a translation for every text the app and the site pages translate", () => {
    const missing = [...translatedTexts(), ...INDIRECT].filter((k) => !(k in VI));
    expect(missing).toEqual([]);
  });

  it("keeps every {placeholder} of the English", () => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const broken = Object.entries(VI).filter(([en, vi]) => names(en).join() !== names(vi).join());
    expect(broken).toEqual([]);
  });

  it("fills in placeholders and falls back to English", () => {
    expect(translate("vi", "Ticket #{n}", { n: 12 })).toBe("Phiếu #12");
    expect(translate("en", "Ticket #{n}", { n: 12 })).toBe("Ticket #12");
    expect(translate("vi", "Some text nobody translated")).toBe("Some text nobody translated");
  });

  it("uses the device's saved choice, else the browser's language", () => {
    expect(pickLang("vi", "en-US")).toBe("vi");
    expect(pickLang("en", "vi-VN,vi;q=0.9")).toBe("en");
    expect(pickLang(undefined, "vi-VN,vi;q=0.9,en;q=0.8")).toBe("vi");
    expect(pickLang(undefined, "en-US,en;q=0.9")).toBe("en");
    expect(pickLang("fr", undefined)).toBe("en");
  });
});

describe("receipt language", () => {
  it("prints the receipt in the salon's receipt language", async () => {
    const { receiptDoc } = await import("../domain/printDoc");
    const { demoState } = await import("../domain/seed");
    const state = demoState();
    const ticket = {
      id: "T1", number: 7, status: "paid", customerId: null, customerName: "Walk-in", createdAt: "2026-12-20T15:00:00Z",
      paidAt: "2026-12-20T15:30:00Z", lines: [{ id: "L1", serviceId: "s-mani", name: "Classic Manicure", priceCents: 2000, staffId: "t-anna" }],
      discountCents: 0, pointsRedeemed: 0, pointsDiscountCents: 0, taxCents: 0, tips: {}, totalCents: 2000,
      payments: [{ method: "cash", amountCents: 2000, tenderedCents: 2000 }], pointsEarned: 0,
    } as unknown as Parameters<typeof receiptDoc>[0];
    const text = (lang: "en" | "vi") =>
      JSON.stringify(receiptDoc(ticket, { ...state, settings: { ...state.settings, receiptLang: lang } }));
    expect(text("en")).toContain("Customer: Walk-in");
    expect(text("vi")).toContain("Khách: Khách vãng lai");
    expect(text("vi")).toContain("TỔNG CỘNG");
  });
});

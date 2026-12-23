import { localeOf, translate, type Vars } from "../i18n/i18n";
import { fmt } from "./money";
import { changeDue, subtotal } from "./ticket";
import type { PosState, PrinterSettings, Settings, Ticket } from "./types";

/** A receipt as printer-neutral lines; the server turns it into ESC/POS bytes. */
export type PrintLine =
  | { kind: "text"; text: string; align?: "left" | "center" | "right"; bold?: boolean; big?: boolean }
  | { kind: "pair"; left: string; right: string; bold?: boolean }
  | { kind: "rule" }
  | { kind: "feed"; lines: number };

export type PrintDoc = PrintLine[];

/** Characters per line in the printer's normal font. */
export function charsPerLine(paperWidthMm: PrinterSettings["paperWidthMm"]): number {
  return paperWidthMm === 58 ? 32 : 48;
}

export function receiptDoc(t: Ticket, state: Pick<PosState, "settings" | "staff">): PrintDoc {
  const { settings } = state;
  const lang = settings.receiptLang ?? "en";
  const rt = (text: string, vars?: Vars) => translate(lang, text, vars);
  const staffName = (id: string | null) => state.staff.find((s) => s.id === id)?.name ?? "";
  const tipTotal = Object.values(t.tips).reduce((a, b) => a + b, 0);
  const change = changeDue(t.payments);
  const doc: PrintDoc = [
    ...header(settings),
    { kind: "pair", left: rt("Ticket #{n}", { n: t.number }), right: new Date(t.paidAt ?? t.createdAt).toLocaleString(localeOf(lang)) },
    { kind: "text", text: rt("Customer: {name}", { name: t.customerName === "Walk-in" ? rt("Walk-in") : t.customerName }) },
    { kind: "rule" },
  ];
  for (const l of t.lines) {
    const tech = staffName(l.staffId);
    doc.push({ kind: "pair", left: tech ? `${l.name} (${tech})` : l.name, right: fmt(l.priceCents) });
  }
  doc.push({ kind: "rule" }, { kind: "pair", left: rt("Subtotal"), right: fmt(subtotal(t.lines)) });
  if (t.discountCents > 0) doc.push({ kind: "pair", left: rt("Discount"), right: `-${fmt(t.discountCents)}` });
  if (t.pointsDiscountCents > 0) doc.push({ kind: "pair", left: rt("Points ({n})", { n: t.pointsRedeemed }), right: `-${fmt(t.pointsDiscountCents)}` });
  if (t.taxCents > 0) doc.push({ kind: "pair", left: rt("Tax"), right: fmt(t.taxCents) });
  if (tipTotal > 0) doc.push({ kind: "pair", left: rt("Tips"), right: fmt(tipTotal) });
  doc.push({ kind: "pair", left: rt("TOTAL"), right: fmt(t.totalCents), bold: true });
  for (const p of t.payments) {
    const label = p.method === "giftcard" ? rt("Gift card {code}", { code: p.giftCardCode ?? "" }) : p.method === "cash" ? rt("Cash") : rt("Card");
    doc.push({ kind: "pair", left: label, right: fmt(p.tenderedCents ?? p.amountCents) });
  }
  if (change > 0) doc.push({ kind: "pair", left: rt("Change"), right: fmt(change) });
  if (t.pointsEarned > 0) doc.push({ kind: "text", text: rt("Points earned: {n}", { n: t.pointsEarned }) });
  if (t.status === "void") doc.push({ kind: "text", text: `${rt("VOID")}: ${t.voidReason ?? ""}`, bold: true, align: "center" });
  doc.push({ kind: "rule" }, { kind: "text", text: settings.receiptFooter, align: "center" });
  return doc;
}

/** A short page that shows the printer works and the paper width is right. */
export function testPageDoc(settings: Settings, at: Date = new Date()): PrintDoc {
  const width = charsPerLine(settings.printer.paperWidthMm);
  const where = {
    browser: "Print dialog",
    network: `${settings.printer.host}:${settings.printer.port}`,
    cups: settings.printer.cupsName,
  }[settings.printer.mode];
  return [
    ...header(settings),
    { kind: "text", text: "PRINTER TEST", align: "center", bold: true, big: true },
    { kind: "text", text: at.toLocaleString(), align: "center" },
    { kind: "rule" },
    { kind: "pair", left: "Printer", right: where },
    { kind: "pair", left: "Paper", right: `${settings.printer.paperWidthMm}mm, ${width} chars` },
    { kind: "text", text: "1234567890".repeat(Math.ceil(width / 10)).slice(0, width) },
    { kind: "pair", left: "Bold total", right: fmt(4250), bold: true },
    { kind: "rule" },
    { kind: "text", text: "If this page looks right, the", align: "center" },
    { kind: "text", text: "receipt printer is ready.", align: "center" },
  ];
}

export function header(settings: Settings): PrintDoc {
  const doc: PrintDoc = [{ kind: "text", text: settings.salonName, align: "center", bold: true, big: true }];
  if (settings.address) doc.push({ kind: "text", text: settings.address, align: "center" });
  if (settings.phone) doc.push({ kind: "text", text: settings.phone, align: "center" });
  doc.push({ kind: "rule" });
  return doc;
}

/**
 * Lays the document out as plain text lines of a fixed width. Long text wraps;
 * in a pair the right side is kept whole and the left side wraps.
 */
export function layoutLines(doc: PrintDoc, width: number): { text: string; bold?: boolean; big?: boolean }[] {
  const out: { text: string; bold?: boolean; big?: boolean }[] = [];
  for (const line of doc) {
    if (line.kind === "rule") out.push({ text: "-".repeat(width) });
    else if (line.kind === "feed") for (let i = 0; i < line.lines; i++) out.push({ text: "" });
    else if (line.kind === "pair") {
      const right = line.right.slice(0, width);
      const leftWidth = Math.max(1, width - right.length - 1);
      const left = wrap(line.left, leftWidth);
      left.forEach((l, i) => {
        const last = i === left.length - 1;
        out.push({ text: last ? l.padEnd(width - right.length) + right : l, bold: line.bold });
      });
    } else {
      const w = line.big ? Math.floor(width / 2) : width;
      for (const l of wrap(line.text, w)) {
        const pad = w - l.length;
        const text = line.align === "center" ? " ".repeat(Math.floor(pad / 2)) + l
          : line.align === "right" ? " ".repeat(pad) + l : l;
        out.push({ text, bold: line.bold, big: line.big });
      }
    }
  }
  return out;
}

function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let cur = "";
  for (let w of words) {
    while (w.length > width) {
      if (cur) { lines.push(cur); cur = ""; }
      lines.push(w.slice(0, width));
      w = w.slice(width);
    }
    if (!w) continue;
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= width) cur += " " + w;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

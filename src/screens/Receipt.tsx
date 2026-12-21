import { useEffect, useState } from "react";
import { fmt } from "../domain/money";
import { receiptDoc } from "../domain/printDoc";
import { changeDue } from "../domain/ticket";
import { printOnServer, serverPrintingAvailable, ServerPrintingOffError } from "../state/printing";
import { useStore } from "../state/store";
import { localeOf, translate, type Vars } from "../i18n/i18n";
import { t } from "../i18n/lang";
import { Modal } from "../ui/common";

/** `justPaid` prints automatically when Settings → Receipt printer asks for it. */
export function Receipt({ ticketId, onClose, justPaid }: { ticketId: string; onClose: () => void; justPaid?: boolean }) {
  const { state } = useStore();
  const tk = state.tickets.find((x) => x.id === ticketId);
  const printer = state.settings.printer;
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [printing, setPrinting] = useState(false);

  const print = async () => {
    if (!tk) return;
    if (printer.mode === "browser") return window.print();
    setPrinting(true);
    setPrintMsg(null);
    try {
      // A server with printing turned off (the cloud copy) can't reach the salon's printer.
      if (!(await serverPrintingAvailable())) throw new ServerPrintingOffError();
      await printOnServer(printer, receiptDoc(tk, state));
      setPrintMsg({ ok: true, text: t("Sent to the receipt printer.") });
    } catch (e) {
      if (e instanceof ServerPrintingOffError) return window.print();
      setPrintMsg({ ok: false, text: `${t((e as Error).message)} ${t("You can use the print dialog instead.")}` });
    } finally {
      setPrinting(false);
    }
  };

  // Once, when the receipt opens. Later re-renders (e.g. the server confirming
  // the sale) must not cancel or repeat it.
  useEffect(() => {
    if (!justPaid || !printer.autoPrint) return;
    // Let the receipt render before the print dialog takes over the page.
    const id = setTimeout(() => void print(), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!tk) return null;
  const { settings } = state;
  // The receipt is for the customer: it uses the salon's receipt language, not this device's.
  const rl = settings.receiptLang;
  const rt = (text: string, vars?: Vars) => translate(rl, text, vars);
  const staffName = (id: string | null) => state.staff.find((s) => s.id === id)?.name ?? "";
  const tipTotal = Object.values(tk.tips).reduce((a, b) => a + b, 0);
  const change = changeDue(tk.payments);
  const subtotal = tk.lines.reduce((s, l) => s + l.priceCents, 0);

  return (
    <Modal title={tk.status === "void" ? t("Receipt (VOID)") : t("Sale complete")} onClose={onClose}>
      {change > 0 && <div className="change big">{t("Change due")} <b>{fmt(change)}</b></div>}
      <div className="receipt" id="receipt">
        <h3>{settings.salonName}</h3>
        <p>{settings.address}<br />{settings.phone}</p>
        <hr />
        <p className="row between"><span>{rt("Ticket #{n}", { n: tk.number })}</span><span>{new Date(tk.paidAt ?? tk.createdAt).toLocaleString(localeOf(rl))}</span></p>
        <p>{rt("Customer: {name}", { name: tk.customerName === "Walk-in" ? rt("Walk-in") : tk.customerName })}</p>
        <hr />
        {tk.lines.map((l) => (
          <p key={l.id} className="row between"><span>{l.name} <i>({staffName(l.staffId)})</i></span><span>{fmt(l.priceCents)}</span></p>
        ))}
        <hr />
        <p className="row between"><span>{rt("Subtotal")}</span><span>{fmt(subtotal)}</span></p>
        {tk.discountCents > 0 && <p className="row between"><span>{rt("Discount")}</span><span>−{fmt(tk.discountCents)}</span></p>}
        {tk.pointsDiscountCents > 0 && <p className="row between"><span>{rt("Points ({n})", { n: tk.pointsRedeemed })}</span><span>−{fmt(tk.pointsDiscountCents)}</span></p>}
        {tk.taxCents > 0 && <p className="row between"><span>{rt("Tax")}</span><span>{fmt(tk.taxCents)}</span></p>}
        {tipTotal > 0 && <p className="row between"><span>{rt("Tips")}</span><span>{fmt(tipTotal)}</span></p>}
        <p className="row between total"><span>{rt("TOTAL")}</span><span>{fmt(tk.totalCents)}</span></p>
        {tk.payments.map((p, i) => (
          <p key={i} className="row between">
            <span>{p.method === "giftcard" ? rt("Gift card {code}", { code: p.giftCardCode ?? "" }) : p.method === "cash" ? rt("Cash") : rt("Card")}</span>
            <span>{fmt(p.tenderedCents ?? p.amountCents)}</span>
          </p>
        ))}
        {change > 0 && <p className="row between"><span>{rt("Change")}</span><span>{fmt(change)}</span></p>}
        {tk.pointsEarned > 0 && <p>{rt("Points earned: {n}", { n: tk.pointsEarned })}</p>}
        {tk.status === "void" && <p className="void-stamp">{rt("VOID")}: {tk.voidReason}</p>}
        <hr />
        <p className="center">{settings.receiptFooter}</p>
      </div>
      {printMsg && <p className={printMsg.ok ? "ok" : "error"}>{printMsg.text}</p>}
      <div className="row end">
        <button className="btn" onClick={onClose}>{t("Done")}</button>
        {printer.mode !== "browser" && printMsg && !printMsg.ok && (
          <button className="btn" onClick={() => window.print()}>{t("Print dialog")}</button>
        )}
        <button className="btn primary" disabled={printing} onClick={() => void print()}>🖨 {t("Print receipt")}</button>
      </div>
    </Modal>
  );
}

import { useEffect, useState } from "react";
import { fmt } from "../domain/money";
import { receiptDoc } from "../domain/printDoc";
import { changeDue } from "../domain/ticket";
import { printOnServer, serverPrintingAvailable, ServerPrintingOffError } from "../state/printing";
import { useStore } from "../state/store";
import { Modal } from "../ui/common";

/** `justPaid` prints automatically when Settings → Receipt printer asks for it. */
export function Receipt({ ticketId, onClose, justPaid }: { ticketId: string; onClose: () => void; justPaid?: boolean }) {
  const { state } = useStore();
  const t = state.tickets.find((x) => x.id === ticketId);
  const printer = state.settings.printer;
  const [printMsg, setPrintMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [printing, setPrinting] = useState(false);

  const print = async () => {
    if (!t) return;
    if (printer.mode === "browser") return window.print();
    setPrinting(true);
    setPrintMsg(null);
    try {
      // A server with printing turned off (the cloud copy) can't reach the salon's printer.
      if (!(await serverPrintingAvailable())) throw new ServerPrintingOffError();
      await printOnServer(printer, receiptDoc(t, state));
      setPrintMsg({ ok: true, text: "Sent to the receipt printer." });
    } catch (e) {
      if (e instanceof ServerPrintingOffError) return window.print();
      setPrintMsg({ ok: false, text: `${(e as Error).message} You can use the print dialog instead.` });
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

  if (!t) return null;
  const { settings } = state;
  const staffName = (id: string | null) => state.staff.find((s) => s.id === id)?.name ?? "";
  const tipTotal = Object.values(t.tips).reduce((a, b) => a + b, 0);
  const change = changeDue(t.payments);
  const subtotal = t.lines.reduce((s, l) => s + l.priceCents, 0);

  return (
    <Modal title={t.status === "void" ? "Receipt (VOID)" : "Sale complete"} onClose={onClose}>
      {change > 0 && <div className="change big">Change due <b>{fmt(change)}</b></div>}
      <div className="receipt" id="receipt">
        <h3>{settings.salonName}</h3>
        <p>{settings.address}<br />{settings.phone}</p>
        <hr />
        <p className="row between"><span>Ticket #{t.number}</span><span>{new Date(t.paidAt ?? t.createdAt).toLocaleString()}</span></p>
        <p>Customer: {t.customerName}</p>
        <hr />
        {t.lines.map((l) => (
          <p key={l.id} className="row between"><span>{l.name} <i>({staffName(l.staffId)})</i></span><span>{fmt(l.priceCents)}</span></p>
        ))}
        <hr />
        <p className="row between"><span>Subtotal</span><span>{fmt(subtotal)}</span></p>
        {t.discountCents > 0 && <p className="row between"><span>Discount</span><span>−{fmt(t.discountCents)}</span></p>}
        {t.pointsDiscountCents > 0 && <p className="row between"><span>Points ({t.pointsRedeemed})</span><span>−{fmt(t.pointsDiscountCents)}</span></p>}
        {t.taxCents > 0 && <p className="row between"><span>Tax</span><span>{fmt(t.taxCents)}</span></p>}
        {tipTotal > 0 && <p className="row between"><span>Tips</span><span>{fmt(tipTotal)}</span></p>}
        <p className="row between total"><span>TOTAL</span><span>{fmt(t.totalCents)}</span></p>
        {t.payments.map((p, i) => (
          <p key={i} className="row between">
            <span>{p.method === "giftcard" ? `Gift card ${p.giftCardCode}` : p.method === "cash" ? "Cash" : "Card"}</span>
            <span>{fmt(p.tenderedCents ?? p.amountCents)}</span>
          </p>
        ))}
        {change > 0 && <p className="row between"><span>Change</span><span>{fmt(change)}</span></p>}
        {t.pointsEarned > 0 && <p>Points earned: {t.pointsEarned}</p>}
        {t.status === "void" && <p className="void-stamp">VOID: {t.voidReason}</p>}
        <hr />
        <p className="center">{settings.receiptFooter}</p>
      </div>
      {printMsg && <p className={printMsg.ok ? "ok" : "error"}>{printMsg.text}</p>}
      <div className="row end">
        <button className="btn" onClick={onClose}>Done</button>
        {printer.mode !== "browser" && printMsg && !printMsg.ok && (
          <button className="btn" onClick={() => window.print()}>Print dialog</button>
        )}
        <button className="btn primary" disabled={printing} onClick={() => void print()}>🖨 Print receipt</button>
      </div>
    </Modal>
  );
}

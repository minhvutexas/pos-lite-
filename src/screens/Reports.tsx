import { useState } from "react";
import { dayKey, fmt } from "../domain/money";
import { dailyReport, reportToCsv } from "../domain/report";
import { nowIso, useStore } from "../state/store";
import { download, PinPrompt } from "../ui/common";
import { Receipt } from "./Receipt";

export function Reports() {
  const { state, dispatch } = useStore();
  const [day, setDay] = useState(() => dayKey(new Date()));
  const [voidId, setVoidId] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const r = dailyReport(state, day);
  const voided = state.tickets.filter((t) => t.status === "void" && t.voidedAt && dayKey(t.voidedAt) === day);

  const stat = (label: string, cents: number, sub?: string) => (
    <div className="stat"><span>{label}</span><b>{fmt(cents)}</b>{sub && <small>{sub}</small>}</div>
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>Daily report</h1>
        <div className="row">
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button className="btn" onClick={() => window.print()}>🖨 Print</button>
          <button className="btn primary" onClick={() => download(`pos-unijv-report-${day}.csv`, reportToCsv(r), "text/csv")}>Export CSV (Excel)</button>
        </div>
      </div>

      <div className="stats">
        {stat("Service sales", r.salesCents, `${r.paidTickets.length} tickets`)}
        {stat("Discounts", r.discountCents)}
        {stat("Tax", r.taxCents)}
        {stat("Tips", r.tipsCents)}
        {stat("Collected", r.totalCents, r.voidCount ? `${r.voidCount} voided` : undefined)}
        {stat("Cash in drawer", r.cashInDrawerCents, "tickets + gift card sales")}
      </div>

      <div className="cards-2">
        <section className="panel">
          <h2>Payments</h2>
          <dl className="totals">
            <dt>Cash</dt><dd>{fmt(r.byMethod.cash)}</dd>
            <dt>Card</dt><dd>{fmt(r.byMethod.card)}</dd>
            <dt>Gift card redeemed</dt><dd>{fmt(r.byMethod.giftcard)}</dd>
          </dl>
        </section>
        <section className="panel">
          <h2>Gift cards sold</h2>
          <dl className="totals">
            <dt>Cards sold / reloaded</dt><dd>{r.giftCardSales.count}</dd>
            <dt>Paid cash</dt><dd>{fmt(r.giftCardSales.byMethod.cash)}</dd>
            <dt>Paid card</dt><dd>{fmt(r.giftCardSales.byMethod.card)}</dd>
            <dt className="grand">Total</dt><dd className="grand">{fmt(r.giftCardSales.amountCents)}</dd>
          </dl>
        </section>
      </div>

      <h2>Technician payout</h2>
      <table className="data">
        <thead><tr><th>Technician</th><th className="num">Tickets</th><th className="num">Sales</th><th className="num">Commission</th><th className="num">Tips</th><th className="num">Payout</th></tr></thead>
        <tbody>
          {r.staff.length === 0 && <tr><td colSpan={6} className="empty">No sales on this day.</td></tr>}
          {r.staff.map((s) => (
            <tr key={s.staffId}>
              <td>{s.name}</td><td className="num">{s.tickets}</td><td className="num">{fmt(s.salesCents)}</td>
              <td className="num">{fmt(s.commissionCents)}</td><td className="num">{fmt(s.tipsCents)}</td><td className="num"><b>{fmt(s.payoutCents)}</b></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Tickets</h2>
      <table className="data">
        <thead><tr><th>#</th><th>Time</th><th>Customer</th><th>Services</th><th>Paid by</th><th className="num">Total</th><th /></tr></thead>
        <tbody>
          {r.paidTickets.length + voided.length === 0 && <tr><td colSpan={7} className="empty">No tickets.</td></tr>}
          {[...r.paidTickets, ...voided].sort((a, b) => a.number - b.number).map((t) => (
            <tr key={t.id} className={t.status === "void" ? "voided" : ""}>
              <td>{t.number}</td>
              <td>{new Date(t.paidAt ?? t.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</td>
              <td>{t.customerName}</td>
              <td>{t.lines.map((l) => l.name).join(", ")}</td>
              <td>{t.status === "void" ? <span className="chip" style={{ background: "#991b1b" }}>VOID</span> : [...new Set(t.payments.map((p) => p.method))].join(" + ")}</td>
              <td className="num">{fmt(t.totalCents)}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => setReceiptId(t.id)}>Receipt</button>
                {t.status === "paid" && <button className="btn sm danger-outline" onClick={() => setVoidId(t.id)}>Void</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {voidId && (
        <PinPrompt
          title="Void ticket"
          askReason
          onCancel={() => setVoidId(null)}
          onConfirm={(reason) => {
            dispatch({ type: "voidTicket", at: nowIso(), ticketId: voidId, reason });
            setVoidId(null);
          }}
        />
      )}
      {receiptId && <Receipt ticketId={receiptId} onClose={() => setReceiptId(null)} />}
    </div>
  );
}

import { useState } from "react";
import { dayKey, fmt } from "../domain/money";
import { dailyReport, reportToCsv } from "../domain/report";
import { nowIso, useStore } from "../state/store";
import { CodePrompt } from "../ui/codes";
import { download } from "../ui/common";
import { customerLabel, locale, t } from "../i18n/lang";
import { Receipt } from "./Receipt";

const PAID_LABEL = { cash: "Cash", card: "Card", giftcard: "Gift card" } as const;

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
        <h1>{t("Daily report")}</h1>
        <div className="row">
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          <button className="btn" onClick={() => window.print()}>🖨 {t("Print")}</button>
          <button className="btn primary" onClick={() => download(`pos-unijv-report-${day}.csv`, reportToCsv(r), "text/csv")}>{t("Export CSV (Excel)")}</button>
        </div>
      </div>

      <div className="stats">
        {stat(t("Service sales"), r.salesCents, t("{n} tickets", { n: r.paidTickets.length }))}
        {stat(t("Discounts"), r.discountCents)}
        {stat(t("Tax"), r.taxCents)}
        {stat(t("Tips"), r.tipsCents)}
        {stat(t("Collected"), r.totalCents, r.voidCount ? t("{n} voided", { n: r.voidCount }) : undefined)}
        {stat(t("Cash in drawer"), r.cashInDrawerCents, t("tickets + gift card sales"))}
      </div>

      <div className="cards-2">
        <section className="panel">
          <h2>{t("Payments")}</h2>
          <dl className="totals">
            <dt>{t("Cash")}</dt><dd>{fmt(r.byMethod.cash)}</dd>
            <dt>{t("Card")}</dt><dd>{fmt(r.byMethod.card)}</dd>
            <dt>{t("Gift card redeemed")}</dt><dd>{fmt(r.byMethod.giftcard)}</dd>
          </dl>
        </section>
        <section className="panel">
          <h2>{t("Gift cards sold")}</h2>
          <dl className="totals">
            <dt>{t("Cards sold / reloaded")}</dt><dd>{r.giftCardSales.count}</dd>
            <dt>{t("Paid cash")}</dt><dd>{fmt(r.giftCardSales.byMethod.cash)}</dd>
            <dt>{t("Paid card")}</dt><dd>{fmt(r.giftCardSales.byMethod.card)}</dd>
            <dt className="grand">{t("Total")}</dt><dd className="grand">{fmt(r.giftCardSales.amountCents)}</dd>
          </dl>
        </section>
      </div>

      <h2>{t("Technician payout")}</h2>
      <table className="data">
        <thead><tr><th>{t("Technician")}</th><th className="num">{t("Tickets")}</th><th className="num">{t("Sales")}</th><th className="num">{t("Commission")}</th><th className="num">{t("Tips")}</th><th className="num">{t("Payout")}</th></tr></thead>
        <tbody>
          {r.staff.length === 0 && <tr><td colSpan={6} className="empty">{t("No sales on this day.")}</td></tr>}
          {r.staff.map((s) => (
            <tr key={s.staffId}>
              <td>{s.name}</td><td className="num">{s.tickets}</td><td className="num">{fmt(s.salesCents)}</td>
              <td className="num">{fmt(s.commissionCents)}</td><td className="num">{fmt(s.tipsCents)}</td><td className="num"><b>{fmt(s.payoutCents)}</b></td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>{t("Tickets")}</h2>
      <table className="data">
        <thead><tr><th>#</th><th>{t("Time")}</th><th>{t("Customer")}</th><th>{t("Services")}</th><th>{t("Paid by")}</th><th className="num">{t("Total")}</th><th /></tr></thead>
        <tbody>
          {r.paidTickets.length + voided.length === 0 && <tr><td colSpan={7} className="empty">{t("No tickets.")}</td></tr>}
          {[...r.paidTickets, ...voided].sort((a, b) => a.number - b.number).map((tk) => (
            <tr key={tk.id} className={tk.status === "void" ? "voided" : ""}>
              <td>{tk.number}</td>
              <td>{new Date(tk.paidAt ?? tk.createdAt).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" })}</td>
              <td>{customerLabel(tk.customerName)}</td>
              <td>{tk.lines.map((l) => l.name).join(", ")}</td>
              <td>{tk.status === "void" ? <span className="chip" style={{ background: "#991b1b" }}>{t("VOID")}</span> : [...new Set(tk.payments.map((p) => t(PAID_LABEL[p.method])))].join(" + ")}</td>
              <td className="num">{fmt(tk.totalCents)}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => setReceiptId(tk.id)}>{t("Receipt")}</button>
                {tk.status === "paid" && <button className="btn sm danger-outline" onClick={() => setVoidId(tk.id)}>{t("Void")}</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {voidId && (
        <CodePrompt
          level="staff"
          title={t("Void ticket")}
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

import { useState } from "react";
import { centsToInput, fmt, parseMoney, percentOf } from "../domain/money";
import { findGiftCard, validatePayment } from "../domain/reducer";
import { applyTender, changeDue, computeTotals, paidSoFar, salesByStaff } from "../domain/ticket";
import type { Payment, PaymentMethod } from "../domain/types";
import { usePlan } from "../state/plan";
import { nowIso, useStore } from "../state/store";
import { customerLabel, t } from "../i18n/lang";
import { Keypad, Modal } from "../ui/common";

const METHOD_LABEL: Record<PaymentMethod, string> = { cash: "Cash", card: "Card", giftcard: "Gift card" };
const methodLabel = (m: PaymentMethod) => t(METHOD_LABEL[m]);

export function Checkout({ ticketId, onClose, onPaid }: { ticketId: string; onClose: () => void; onPaid: () => void }) {
  const { state, dispatch } = useStore();
  const plan = usePlan();
  const ticket = state.tickets.find((t) => t.id === ticketId)!;
  const customer = state.customers.find((c) => c.id === ticket.customerId);
  const sales = salesByStaff(ticket.lines);

  const [discountText, setDiscountText] = useState("");
  const [discountPct, setDiscountPct] = useState(false);
  const [points, setPoints] = useState(0);
  const [tipText, setTipText] = useState<Record<string, string>>({});
  const [payments, setPayments] = useState<Payment[]>([]);
  const [method, setMethod] = useState<PaymentMethod>("card");
  const [amountText, setAmountText] = useState("");
  const [giftCode, setGiftCode] = useState("");
  const [error, setError] = useState("");

  const discountValue = Number(discountText) || 0;
  const tips = Object.fromEntries(Object.entries(tipText).map(([id, v]) => [id, parseMoney(v) ?? 0]));
  const sub = ticket.lines.reduce((s, l) => s + l.priceCents, 0);
  const checkout = {
    discountCents: discountPct ? percentOf(sub, discountValue) : Math.round(discountValue * 100),
    pointsRedeemed: points,
    tips,
  };
  const totals = computeTotals(ticket.lines, checkout, state.settings);
  const paid = paidSoFar(payments);
  const remaining = totals.totalCents - paid;
  const change = changeDue(payments);
  const editable = payments.length === 0; // lock totals once money is taken

  const maxPoints = customer
    ? Math.min(customer.points, Math.floor((totals.subtotalCents - totals.discountCents) / Math.max(1, state.settings.pointValueCents)))
    : 0;

  const addPayment = () => {
    setError("");
    const cents = amountText ? parseMoney(amountText) : remaining;
    if (cents === null || cents <= 0) return setError(t("Enter an amount."));
    if (method === "giftcard") {
      const card = findGiftCard(state, giftCode);
      if (!card) return setError(t("Gift card not found."));
      const used = payments.filter((p) => p.giftCardCode === card.code).reduce((s, p) => s + p.amountCents, 0);
      const available = card.balanceCents - used;
      if (available <= 0) return setError(t("Gift card {code} has no balance left.", { code: card.code }));
      const p = applyTender(remaining, "giftcard", Math.min(cents, available), card.code);
      if (p) setPayments([...payments, p]);
    } else {
      const p = applyTender(remaining, method, cents);
      if (p) setPayments([...payments, p]);
    }
    setAmountText("");
  };

  const complete = () => {
    const err = validatePayment(state, ticket.id, checkout, payments);
    if (err) return setError(t(err));
    dispatch({ type: "payTicket", at: nowIso(), ticketId: ticket.id, checkout, payments });
    onPaid();
  };

  return (
    <Modal title={t("Checkout · Ticket #{n} · {name}", { n: ticket.number, name: customerLabel(ticket.customerName) })} onClose={onClose} wide>
      <div className="checkout">
        <div className="checkout-left">
          <table className="lines compact">
            <tbody>
              {ticket.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.name}</td>
                  <td className="muted">{state.staff.find((s) => s.id === l.staffId)?.name ?? <span className="error">{t("Unassigned")}</span>}</td>
                  <td className="num">{fmt(l.priceCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <fieldset disabled={!editable}>
            <div className="field-row">
              <label>{t("Discount")}</label>
              <input inputMode="decimal" value={discountText} onChange={(e) => setDiscountText(e.target.value)} placeholder="0" />
              <div className="seg">
                <button className={!discountPct ? "on" : ""} onClick={() => setDiscountPct(false)}>$</button>
                <button className={discountPct ? "on" : ""} onClick={() => setDiscountPct(true)}>%</button>
              </div>
            </div>

            {customer && state.settings.rewardsEnabled && (
              <div className="field-row">
                <label>{t("Points")} <span className="muted small">{t("({n} available, {value}/pt)", { n: customer.points, value: fmt(state.settings.pointValueCents) })}</span></label>
                <input type="number" min={0} max={maxPoints} value={points || ""} placeholder="0"
                  onChange={(e) => setPoints(Math.min(maxPoints, Math.max(0, Math.floor(Number(e.target.value) || 0))))} />
                <button className="btn sm" onClick={() => setPoints(maxPoints)}>{t("Max")}</button>
              </div>
            )}

            <h3>{t("Tips")}</h3>
            {Object.entries(sales).map(([staffId, staffSales]) => {
              const s = state.staff.find((x) => x.id === staffId);
              return (
                <div className="field-row" key={staffId}>
                  <label><span className="dot" style={{ background: s?.color }} /> {s?.name}</label>
                  <input inputMode="decimal" placeholder="0.00" value={tipText[staffId] ?? ""}
                    onChange={(e) => setTipText({ ...tipText, [staffId]: e.target.value })} />
                  <div className="seg">
                    {[15, 18, 20].map((pct) => (
                      <button key={pct} onClick={() => setTipText({ ...tipText, [staffId]: centsToInput(percentOf(staffSales, pct)) })}>{pct}%</button>
                    ))}
                  </div>
                </div>
              );
            })}
          </fieldset>
          {!editable && <p className="muted small">{t("Remove payments to change discount or tips.")}</p>}

          <dl className="totals">
            <dt>{t("Subtotal")}</dt><dd>{fmt(totals.subtotalCents)}</dd>
            {totals.discountCents > 0 && <><dt>{t("Discount")}</dt><dd>−{fmt(totals.discountCents)}</dd></>}
            {totals.pointsDiscountCents > 0 && <><dt>{t("Points")}</dt><dd>−{fmt(totals.pointsDiscountCents)}</dd></>}
            {state.settings.taxRatePct > 0 && <><dt>{t("Tax ({pct}%)", { pct: state.settings.taxRatePct })}</dt><dd>{fmt(totals.taxCents)}</dd></>}
            {totals.tipCents > 0 && <><dt>{t("Tips")}</dt><dd>{fmt(totals.tipCents)}</dd></>}
            <dt className="grand">{t("Total")}</dt><dd className="grand">{fmt(totals.totalCents)}</dd>
          </dl>
        </div>

        <div className="checkout-right">
          <div className="seg big">
            {(Object.keys(METHOD_LABEL) as PaymentMethod[]).filter((m) => m !== "giftcard" || plan?.giftCards).map((m) => (
              <button key={m} className={method === m ? "on" : ""} onClick={() => setMethod(m)}>{methodLabel(m)}</button>
            ))}
          </div>
          {method === "giftcard" && (
            <input className="search" placeholder={t("Gift card code")} value={giftCode} onChange={(e) => setGiftCode(e.target.value.toUpperCase())} />
          )}
          {method === "giftcard" && giftCode && (
            <p className="small muted">
              {findGiftCard(state, giftCode) ? t("Balance {amount}", { amount: fmt(findGiftCard(state, giftCode)!.balanceCents) }) : t("No card with that code")}
            </p>
          )}
          <div className="amount-display">{amountText ? `$${amountText}` : <span className="muted">{t("{amount} (exact)", { amount: fmt(Math.max(0, remaining)) })}</span>}</div>
          {method === "cash" && (
            <div className="row quick">
              {[2000, 5000, 10000].map((c) => (
                <button key={c} className="btn sm" onClick={() => setAmountText(centsToInput(c))}>{fmt(c)}</button>
              ))}
            </div>
          )}
          <Keypad value={amountText} onChange={setAmountText} />
          <button className="btn primary wide" disabled={remaining <= 0} onClick={addPayment}>
            {t("Add {method} payment", { method: methodLabel(method) })}
          </button>

          <ul className="payments">
            {payments.map((p, i) => (
              <li key={i}>
                <span>{methodLabel(p.method)}{p.giftCardCode ? ` ${p.giftCardCode}` : ""}</span>
                <b>{fmt(p.amountCents)}</b>
                <button className="btn ghost sm" onClick={() => setPayments(payments.filter((_, j) => j !== i))} aria-label={t("Remove payment")}>✕</button>
              </li>
            ))}
          </ul>
          <div className="balance">
            <span>{remaining > 0 ? t("Remaining") : t("Paid in full")}</span>
            <b>{fmt(Math.max(0, remaining))}</b>
          </div>
          {change > 0 && <div className="change">{t("Change due")} <b>{fmt(change)}</b></div>}
          {error && <p className="error">{error}</p>}
          <button className="btn success wide lg" disabled={remaining !== 0} onClick={complete}>{t("Complete sale")}</button>
        </div>
      </div>
    </Modal>
  );
}

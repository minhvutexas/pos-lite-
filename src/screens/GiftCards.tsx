import { useState } from "react";
import { fmt, parseMoney } from "../domain/money";
import { findGiftCard } from "../domain/reducer";
import type { PaymentMethod } from "../domain/types";
import { nowIso, useStore } from "../state/store";
import { locale, t } from "../i18n/lang";

const KIND_LABEL: Record<string, string> = { sold: "Sold", reload: "Reload", redeem: "Redeemed", refund: "Refund" };
const PAID_LABEL: Record<string, string> = { cash: "Cash", card: "Card", giftcard: "Gift card" };

function randomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return "GC" + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => chars[b % chars.length]).join("");
}

export function GiftCards() {
  const { state, dispatch } = useStore();
  const [code, setCode] = useState(randomCode);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [name, setName] = useState("");
  const [lookup, setLookup] = useState("");
  const [msg, setMsg] = useState("");
  const existing = findGiftCard(state, code);
  const found = lookup ? findGiftCard(state, lookup) : undefined;

  const sell = () => {
    const cents = parseMoney(amount);
    if (!code.trim() || !cents) return setMsg(t("Enter a code and an amount."));
    dispatch({ type: "sellGiftCard", at: nowIso(), code, amountCents: cents, method, customerName: name.trim() });
    setMsg(t(existing ? "Reloaded {code} for {amount} ({method})." : "Sold {code} for {amount} ({method}).", { code: code.toUpperCase(), amount: fmt(cents), method: t(PAID_LABEL[method]) }));
    setCode(randomCode());
    setAmount("");
    setName("");
  };

  return (
    <div className="page">
      <div className="page-head"><h1>{t("Gift cards")}</h1></div>
      <div className="cards-2">
        <section className="panel">
          <h2>{t("Sell or reload")}</h2>
          <label className="field">{t("Card code")}
            <div className="row">
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
              <button className="btn sm" onClick={() => setCode(randomCode())}>{t("New code")}</button>
            </div>
          </label>
          {existing && <p className="small">{t("Existing card, current balance {amount}. This will reload it.", { amount: fmt(existing.balanceCents) })}</p>}
          <label className="field">{t("Amount")}
            <input inputMode="decimal" placeholder="50.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <div className="row quick">
            {[25, 50, 100].map((d) => <button key={d} className="btn sm" onClick={() => setAmount(String(d))}>${d}</button>)}
          </div>
          {!existing && <label className="field">{t("Purchaser / recipient")}<input value={name} onChange={(e) => setName(e.target.value)} /></label>}
          <div className="seg">
            {(["cash", "card"] as const).map((m) => (
              <button key={m} className={method === m ? "on" : ""} onClick={() => setMethod(m)}>{m === "cash" ? t("Paid cash") : t("Paid card")}</button>
            ))}
          </div>
          <button className="btn primary wide" onClick={sell}>{existing ? t("Reload card") : t("Sell card")}</button>
          {msg && <p className="ok">{msg}</p>}
        </section>

        <section className="panel">
          <h2>{t("Check balance")}</h2>
          <input className="search" placeholder={t("Enter card code")} value={lookup} onChange={(e) => setLookup(e.target.value.toUpperCase())} />
          {lookup && !found && <p className="muted">{t("No card with that code.")}</p>}
          {found && (
            <>
              <div className="big-number">{fmt(found.balanceCents)}</div>
              <p className="muted">{found.customerName || t("No name")} · {t("issued {date}", { date: new Date(found.createdAt).toLocaleDateString(locale()) })}</p>
              <ul className="history">
                {found.history.slice().reverse().map((h, i) => (
                  <li key={i}>
                    <span>{new Date(h.at).toLocaleString(locale())}</span>
                    <span>{t(KIND_LABEL[h.kind] ?? h.kind)}{h.method ? ` (${t(PAID_LABEL[h.method] ?? h.method)})` : ""}</span>
                    <b className={h.deltaCents < 0 ? "neg" : ""}>{h.deltaCents < 0 ? "−" : "+"}{fmt(Math.abs(h.deltaCents))}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <h2>{t("All cards")}</h2>
      <table className="data">
        <thead><tr><th>{t("Code")}</th><th>{t("Name")}</th><th>{t("Issued")}</th><th className="num">{t("Balance")}</th></tr></thead>
        <tbody>
          {state.giftCards.length === 0 && <tr><td colSpan={4} className="empty">{t("No gift cards sold yet.")}</td></tr>}
          {state.giftCards.slice().reverse().map((g) => (
            <tr key={g.code} onClick={() => setLookup(g.code)} className="clickable">
              <td><code>{g.code}</code></td><td>{g.customerName}</td>
              <td>{new Date(g.createdAt).toLocaleDateString(locale())}</td><td className="num">{fmt(g.balanceCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

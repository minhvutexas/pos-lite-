import { useState } from "react";
import { fmt, parseMoney } from "../domain/money";
import { findGiftCard } from "../domain/reducer";
import type { PaymentMethod } from "../domain/types";
import { nowIso, useStore } from "../state/store";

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
    if (!code.trim() || !cents) return setMsg("Enter a code and an amount.");
    dispatch({ type: "sellGiftCard", at: nowIso(), code, amountCents: cents, method, customerName: name.trim() });
    setMsg(`${existing ? "Reloaded" : "Sold"} ${code.toUpperCase()} for ${fmt(cents)} (${method}).`);
    setCode(randomCode());
    setAmount("");
    setName("");
  };

  return (
    <div className="page">
      <div className="page-head"><h1>Gift cards</h1></div>
      <div className="cards-2">
        <section className="panel">
          <h2>Sell or reload</h2>
          <label className="field">Card code
            <div className="row">
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
              <button className="btn sm" onClick={() => setCode(randomCode())}>New code</button>
            </div>
          </label>
          {existing && <p className="small">Existing card, current balance <b>{fmt(existing.balanceCents)}</b>. This will reload it.</p>}
          <label className="field">Amount
            <input inputMode="decimal" placeholder="50.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <div className="row quick">
            {[25, 50, 100].map((d) => <button key={d} className="btn sm" onClick={() => setAmount(String(d))}>${d}</button>)}
          </div>
          {!existing && <label className="field">Purchaser / recipient<input value={name} onChange={(e) => setName(e.target.value)} /></label>}
          <div className="seg">
            {(["cash", "card"] as const).map((m) => (
              <button key={m} className={method === m ? "on" : ""} onClick={() => setMethod(m)}>{m === "cash" ? "Paid cash" : "Paid card"}</button>
            ))}
          </div>
          <button className="btn primary wide" onClick={sell}>{existing ? "Reload card" : "Sell card"}</button>
          {msg && <p className="ok">{msg}</p>}
        </section>

        <section className="panel">
          <h2>Check balance</h2>
          <input className="search" placeholder="Enter card code" value={lookup} onChange={(e) => setLookup(e.target.value.toUpperCase())} />
          {lookup && !found && <p className="muted">No card with that code.</p>}
          {found && (
            <>
              <div className="big-number">{fmt(found.balanceCents)}</div>
              <p className="muted">{found.customerName || "No name"} · issued {new Date(found.createdAt).toLocaleDateString()}</p>
              <ul className="history">
                {found.history.slice().reverse().map((h, i) => (
                  <li key={i}>
                    <span>{new Date(h.at).toLocaleString()}</span>
                    <span>{h.kind}{h.method ? ` (${h.method})` : ""}</span>
                    <b className={h.deltaCents < 0 ? "neg" : ""}>{h.deltaCents < 0 ? "−" : "+"}{fmt(Math.abs(h.deltaCents))}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <h2>All cards</h2>
      <table className="data">
        <thead><tr><th>Code</th><th>Name</th><th>Issued</th><th className="num">Balance</th></tr></thead>
        <tbody>
          {state.giftCards.length === 0 && <tr><td colSpan={4} className="empty">No gift cards sold yet.</td></tr>}
          {state.giftCards.slice().reverse().map((g) => (
            <tr key={g.code} onClick={() => setLookup(g.code)} className="clickable">
              <td><code>{g.code}</code></td><td>{g.customerName}</td>
              <td>{new Date(g.createdAt).toLocaleDateString()}</td><td className="num">{fmt(g.balanceCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

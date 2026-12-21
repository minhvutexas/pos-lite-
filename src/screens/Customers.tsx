import { useState } from "react";
import { fmt, formatBirthday, formatPhone, normalizePhone, validBirthday } from "../domain/money";
import { daysUntilBirthday, matchesBirthday, type BirthdayFilter } from "../domain/rewards";
import type { Customer } from "../domain/types";
import { newId, nowIso, useStore } from "../state/store";
import { locale, t } from "../i18n/lang";
import { Modal } from "../ui/common";
import { atCustomerLimit } from "../domain/plan";
import { usePlan } from "../state/plan";
import { CustomerLimitNotice } from "../ui/PlanNotice";

export function Customers() {
  const { state } = useStore();
  const [q, setQ] = useState("");
  const [bday, setBday] = useState<BirthdayFilter>("all");
  const [editing, setEditing] = useState<Customer | null>(null);
  const plan = usePlan();
  const full = !!plan && atCustomerLimit(state, plan);
  const rewards = state.settings.rewardsEnabled;
  const digits = normalizePhone(q);
  const today = new Date();
  const list = state.customers
    .filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || (digits && normalizePhone(c.phone).includes(digits)))
    .filter((c) => matchesBirthday(c.birthday, bday, today))
    .sort((a, b) => bday === "all"
      ? a.name.localeCompare(b.name)
      // A birthday list reads best in date order: soonest first, or by day within a month.
      : (bday.startsWith("next") ? daysUntilBirthday(a.birthday, today) - daysUntilBirthday(b.birthday, today) : (a.birthday ?? "").localeCompare(b.birthday ?? ""))
        || a.name.localeCompare(b.name));
  const thisMonth = String(today.getMonth() + 1).padStart(2, "0");
  const monthName = (m: number) => new Date(2000, m, 1).toLocaleDateString(locale(), { month: "long" });
  const cols = rewards ? 7 : 6;

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("Customers")} <span className="badge">{state.customers.length}</span></h1>
        <div className="row">
          <input className="search" placeholder={t("Search name or phone")} value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={bday} onChange={(e) => setBday(e.target.value)} aria-label={t("Filter by birthday")}>
            <option value="all">{t("All birthdays")}</option>
            <option value="next7">{t("Birthday in the next 7 days")}</option>
            <option value="next30">{t("Birthday in the next 30 days")}</option>
            <optgroup label={t("Birthday in…")}>
              {Array.from({ length: 12 }, (_, m) => {
                const v = String(m + 1).padStart(2, "0");
                return <option key={v} value={v}>{monthName(m)}{v === thisMonth ? ` (${t("this month")})` : ""}</option>;
              })}
            </optgroup>
          </select>
          <button className="btn primary" disabled={full} onClick={() => setEditing({ id: newId("C"), name: "", phone: "", points: 0, visits: 0, totalSpentCents: 0, createdAt: nowIso() })}>
            {t("+ Add customer")}
          </button>
        </div>
      </div>
      <CustomerLimitNotice plan={plan} count={state.customers.length} />
      <table className="data">
        <thead>
          <tr><th>{t("Name")}</th><th>{t("Phone")}</th><th>{t("Birthday")}</th><th className="num">{t("Visits")}</th><th className="num">{t("Spent")}</th>{rewards && <th className="num">{t("Points")}</th>}<th /></tr>
        </thead>
        <tbody>
          {list.length === 0 && (
            <tr><td colSpan={cols} className="empty">
              {state.customers.length === 0 ? t("No customers yet. They're added at check-in or checkout.") : (
                <>{t("No customers match.")} <button className="btn sm" onClick={() => { setQ(""); setBday("all"); }}>{t("Show all customers")}</button></>
              )}
            </td></tr>
          )}
          {list.map((c) => (
            <tr key={c.id}>
              <td><b>{c.name}</b>{c.notes && <div className="muted small">{c.notes}</div>}</td>
              <td>{formatPhone(c.phone)}</td>
              <td>{c.birthday ?? ""} {c.birthday?.startsWith(thisMonth) && <span className="chip" style={{ background: "#db2777" }}>🎂 {t("this month")}</span>}</td>
              <td className="num">{c.visits}</td>
              <td className="num">{fmt(c.totalSpentCents)}</td>
              {rewards && <td className="num">{c.points}</td>}
              <td className="num"><button className="btn sm" onClick={() => setEditing(c)}>{t("Edit")}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {editing && <CustomerForm customer={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function CustomerForm({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const [c, setC] = useState(customer);
  const history = state.tickets.filter((t) => t.customerId === c.id && t.status === "paid").slice(-10).reverse();
  const dupe = state.customers.find((x) => x.id !== c.id && normalizePhone(x.phone) === normalizePhone(c.phone) && c.phone);
  const badBirthday = !!c.birthday && !validBirthday(c.birthday);
  const valid = c.name.trim() && normalizePhone(c.phone).length === 10 && !dupe && !badBirthday;

  return (
    <Modal title={customer.name ? t("Edit {name}", { name: customer.name }) : t("New customer")} onClose={onClose}>
      <div className="form-grid">
        <label className="field">{t("Name")}<input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} autoFocus /></label>
        <label className="field">{t("Phone")}<input inputMode="tel" value={c.phone} onChange={(e) => setC({ ...c, phone: e.target.value })} /></label>
        <label className="field">{t("Birthday (MM-DD)")}<input inputMode="numeric" maxLength={5} placeholder="07-24" value={c.birthday ?? ""} onChange={(e) => setC({ ...c, birthday: formatBirthday(e.target.value) || undefined })} /></label>
        {state.settings.rewardsEnabled && <label className="field">{t("Points")}<input type="number" value={c.points} onChange={(e) => setC({ ...c, points: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></label>}
        <label className="field span2">{t("Notes")}<textarea rows={2} value={c.notes ?? ""} onChange={(e) => setC({ ...c, notes: e.target.value })} placeholder={t("Allergies, favourite colour…")} /></label>
      </div>
      {dupe && <p className="error">{t("{name} already uses this phone number.", { name: dupe.name })}</p>}
      {badBirthday && <p className="error">{t("Birthday must be month and day, e.g. 07-24.")}</p>}
      {history.length > 0 && (
        <>
          <h3>{t("Recent visits")}</h3>
          <ul className="history">
            {history.map((tk) => (
              <li key={tk.id}>
                <span>{new Date(tk.paidAt!).toLocaleDateString(locale())}</span>
                <span>{tk.lines.map((l) => l.name).join(", ")}</span>
                <b>{fmt(tk.totalCents)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="row end">
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn primary" disabled={!valid} onClick={() => {
          dispatch({ type: "upsertCustomer", customer: { ...c, name: c.name.trim(), phone: normalizePhone(c.phone) } });
          onClose();
        }}>{t("Save")}</button>
      </div>
    </Modal>
  );
}

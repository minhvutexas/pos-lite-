import { useState } from "react";
import { centsToInput, dayKey, fmt, parseMoney } from "../domain/money";
import {
  addDays, dayText, hoursText, METHOD_LABEL, overlappingShift, payrollReport, payrollToCsv, paySlipDoc, periodOf, PERIOD_DAYS,
  shiftMinutes, type PayrollRow, type Period,
} from "../domain/payroll";
import type { PayrollPayment, Shift } from "../domain/types";
import { lang, locale, t } from "../i18n/lang";
import { newId, nowIso, useStore } from "../state/store";
import { usePrinter } from "../state/usePrinter";
import { download, Modal, PrintPreview } from "../ui/common";

export function Payroll() {
  const { state } = useStore();
  const today = dayKey(new Date());
  // Any day in the period on screen, so changing the start date keeps showing the same dates.
  const [day, setDay] = useState(today);
  const [openId, setOpenId] = useState<string | null>(null);
  const [payId, setPayId] = useState<string | null>(null);
  const [slipId, setSlipId] = useState<string | null>(null);

  const period = periodOf(day, state.settings.payPeriodStart);
  const current = period.start <= today && today <= period.end;
  const r = payrollReport(state, period);
  const row = (id: string | null) => r.rows.find((x) => x.staffId === id);
  const [opened, paying, slip] = [row(openId), row(payId), row(slipId)];

  const stat = (label: string, cents: number) => <div className="stat"><span>{label}</span><b>{fmt(cents)}</b></div>;

  return (
    <div className="page">
      <div className="page-head">
        <h1>{t("Payroll")}</h1>
        <div className="row">
          <button className="btn" onClick={() => window.print()}>🖨 {t("Print")}</button>
          <button className="btn primary" onClick={() => download(`pos-unijv-payroll-${period.start}.csv`, payrollToCsv(r), "text/csv")}>{t("Export CSV (Excel)")}</button>
        </div>
      </div>

      <div className="period-nav">
        <button className="btn" onClick={() => setDay(addDays(period.start, -PERIOD_DAYS))} aria-label={t("Previous pay period")} title={t("Previous pay period")}>‹</button>
        <b>{periodText(period)}</b>
        <button className="btn" disabled={period.end >= today} onClick={() => setDay(addDays(period.start, PERIOD_DAYS))} aria-label={t("Next pay period")} title={t("Next pay period")}>›</button>
        {current
          ? <span className="muted small">{t("This period is still running.")}</span>
          : <button className="btn sm" onClick={() => setDay(today)}>{t("Go to this period")}</button>}
      </div>

      <div className="stats">
        {stat(t("Commission"), r.totals.commissionCents)}
        {stat(t("Hourly pay"), r.totals.hourlyCents)}
        {stat(t("Tips"), r.totals.tipsCents)}
        {stat(t("Total payroll"), r.totals.totalCents)}
        {stat(t("Paid"), r.totals.paidCents)}
        {stat(t("Still owed"), r.totals.owedCents)}
      </div>

      <table className="data payroll">
        <thead>
          <tr>
            <th>{t("Name")}</th><th className="num sales">{t("Sales")}</th><th className="num">{t("Hours")}</th><th className="num">{t("Pay")}</th>
            <th className="num">{t("Tips")}</th><th className="num">{t("Total")}</th><th className="num">{t("Still owed")}</th><th />
          </tr>
        </thead>
        <tbody>
          {r.rows.length === 0 && (
            <tr><td colSpan={8} className="empty">{t("No technicians yet.")} <a href="#/settings/staff">{t("Add your technicians in Settings")}</a></td></tr>
          )}
          {r.rows.map((x) => (
            <tr key={x.staffId}>
              <td>
                <button className="link" onClick={() => setOpenId(x.staffId)}><b>{x.name}</b></button>
                <div className="muted small">{rateText(x)}</div>
                {x.openShifts > 0 && <OpenShift className="small" shifts={x.shifts} />}
                {x.overlapping && (
                  <div className="error small">{t("Already paid for {dates}, which shares days with this period.", { dates: periodText(periodOf(x.overlapping.periodStart, x.overlapping.periodStart)) })}</div>
                )}
              </td>
              <td className="num sales">{x.salesCents ? fmt(x.salesCents) : "–"}</td>
              <td className="num">
                {x.regularMinutes + x.overtimeMinutes ? hoursText(x.regularMinutes + x.overtimeMinutes) : "–"}
                {x.overtimeMinutes > 0 && <div className="muted small">{t("{hours} overtime", { hours: hoursText(x.overtimeMinutes) })}</div>}
              </td>
              <td className="num">{fmt(x.commissionCents + x.regularCents + x.overtimeCents)}</td>
              <td className="num">{fmt(x.tipsCents)}</td>
              <td className="num"><b>{fmt(x.totalCents)}</b></td>
              <td className="num">
                {x.owedCents < 0 ? <span className="error">{t("Overpaid")} {fmt(-x.owedCents)}</span>
                  : x.owedCents === 0 && x.paidCents > 0 ? <span className="ok">✓ {t("Paid")}</span>
                  : fmt(x.owedCents)}
              </td>
              <td><div className="actions">
                <button className="btn sm" onClick={() => setOpenId(x.staffId)}>{t("Hours & details")}</button>
                <button className="btn sm" onClick={() => setSlipId(x.staffId)}>{t("Pay slip")}</button>
                <button className="btn sm primary" disabled={x.owedCents <= 0 || x.openShifts > 0} onClick={() => setPayId(x.staffId)}>{t("Mark paid")}</button>
              </div></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">{t("Totals are before taxes. This page doesn't take out taxes or file anything; give the totals to your accountant or payroll service.")}</p>

      <PayrollSettings />

      {opened && <Details row={opened} period={period} onClose={() => setOpenId(null)} />}
      {paying && <PayForm row={paying} period={period} current={current} onClose={() => setPayId(null)} />}
      {slip && <PaySlip row={slip} period={period} onClose={() => setSlipId(null)} />}
    </div>
  );
}

/** Someone working right now is fine; a shift left open on an earlier day needs a clock-out time. */
function OpenShift({ shifts, className = "" }: { shifts: Shift[]; className?: string }) {
  const forgotten = shifts.some((s) => !s.outAt && dayKey(s.inAt) !== dayKey(new Date()));
  return <div className={`${forgotten ? "error" : "muted"} ${className}`}>{forgotten ? t("Missing clock-out") : t("Clocked in now")}</div>;
}

function periodText(p: Period): string {
  return `${dayText(p.start, locale())} – ${dayText(p.end, locale())}`;
}

function rateText({ rates }: PayrollRow): string {
  return rates.payType === "hourly"
    ? t("{amount}/hour", { amount: fmt(rates.hourlyCents) })
    : t("{pct}% commission", { pct: rates.commissionPct });
}

function PayrollSettings() {
  const { state, dispatch } = useStore();
  const { payPeriodStart, payOvertime } = state.settings;
  const [start, setStart] = useState(payPeriodStart);
  return (
    <section className="panel no-print">
      <h2>{t("Payroll settings")}</h2>
      <div className="row">
        <label className="field">{t("First day of a pay period")}
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <button className="btn primary" disabled={!start || start === payPeriodStart} onClick={() => dispatch({ type: "updateSettings", settings: { payPeriodStart: start } })}>
          {t("Save")}
        </button>
      </div>
      <p className="muted small">{t("Pick the first day of any two-week period. All the others follow from it, every 14 days.")}</p>
      <label className="field checkbox">
        <input type="checkbox" checked={payOvertime} onChange={(e) => dispatch({ type: "updateSettings", settings: { payOvertime: e.target.checked } })} />
        {t("Pay hourly staff 1.5× after 40 hours in a week")}
      </label>
    </section>
  );
}

const time = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });

/** One person's hours and payments in the period. */
function Details({ row, period, onClose }: { row: PayrollRow; period: Period; onClose: () => void }) {
  const { dispatch } = useStore();
  const [editing, setEditing] = useState<Shift | "new" | null>(null);
  if (editing) {
    return <ShiftForm shift={editing === "new" ? null : editing} row={row} period={period} onClose={() => setEditing(null)} />;
  }
  return (
    <Modal wide title={`${row.name} · ${periodText(period)}`} onClose={onClose}>
      <div className="row between">
        <h3>{t("Hours")} {hoursText(row.regularMinutes + row.overtimeMinutes)}</h3>
        <button className="btn sm" onClick={() => setEditing("new")}>{t("+ Add hours")}</button>
      </div>
      <table>
        <thead><tr><th>{t("Day")}</th><th>{t("Clock in")}</th><th>{t("Clock out")}</th><th className="num">{t("Hours")}</th><th /></tr></thead>
        <tbody>
          {row.shifts.length === 0 && <tr><td colSpan={5} className="empty">{t("No hours in this period. They are recorded with Clock in and Out on the Register.")}</td></tr>}
          {row.shifts.map((s) => (
            <tr key={s.id}>
              <td>{new Date(s.inAt).toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" })}</td>
              <td>{time(s.inAt)}</td>
              <td>{s.outAt ? time(s.outAt) : <OpenShift shifts={[s]} />}</td>
              <td className="num">{s.outAt ? hoursText(shiftMinutes(s)) : "–"}</td>
              <td className="num row end">
                <button className="btn sm" onClick={() => setEditing(s)}>{t("Edit")}</button>
                <button className="btn sm danger-outline" onClick={() => {
                  if (window.confirm(t("Remove these hours?"))) dispatch({ type: "deleteShift", shiftId: s.id });
                }}>{t("Remove")}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>{t("Payments")}</h3>
      <table>
        <tbody>
          {row.payments.length === 0 && <tr><td className="empty">{t("Not paid yet for this period.")}</td></tr>}
          {row.payments.map((p) => (
            <tr key={p.id}>
              <td>{new Date(p.paidAt).toLocaleDateString(locale())}</td>
              <td>{t(METHOD_LABEL[p.method])} {p.note}</td>
              <td className="num"><b>{fmt(p.amountCents)}</b></td>
              <td className="num row end">
                <button className="btn sm danger-outline" onClick={() => {
                  if (window.confirm(t("Undo this payment of {amount}?", { amount: fmt(p.amountCents) }))) dispatch({ type: "undoPayStaff", paymentId: p.id });
                }}>{t("Undo payment")}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

function ShiftForm({ shift, row, period, onClose }: { shift: Shift | null; row: PayrollRow; period: Period; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const today = dayKey(new Date());
  const clock = (iso?: string) => (iso ? new Date(iso).toTimeString().slice(0, 5) : "");
  const [day, setDay] = useState(shift ? dayKey(shift.inAt) : today <= period.end ? today : period.end);
  const [inTime, setIn] = useState(clock(shift?.inAt));
  const [outTime, setOut] = useState(clock(shift?.outAt));

  // Keep the exact clocked time when it wasn't changed (the form only shows minutes).
  const at = (d: string, hhmm: string, was?: string) =>
    was && dayKey(was) === d && clock(was) === hhmm ? was : new Date(`${d}T${hhmm}:00`).toISOString();
  let next: Shift | null = null;
  if (day && inTime && outTime && inTime !== outTime) {
    // Clocking out "before" clocking in means after midnight.
    next = {
      id: shift?.id ?? newId("H"), staffId: row.staffId,
      inAt: at(day, inTime, shift?.inAt), outAt: at(outTime < inTime ? addDays(day, 1) : day, outTime, shift?.outAt),
    };
  }
  const clash = next && overlappingShift(state.shifts, next);
  const outside = !!day && (day < period.start || day > period.end);
  const minutes = next ? shiftMinutes(next) : 0;

  return (
    <Modal title={`${shift ? t("Edit hours") : t("Add hours")} · ${row.name}`} onClose={onClose}>
      <label className="field">{t("Day")}<input type="date" value={day} min={period.start} max={period.end} onChange={(e) => setDay(e.target.value)} /></label>
      <div className="form-grid">
        <label className="field">{t("Clock in")}<input type="time" value={inTime} onChange={(e) => setIn(e.target.value)} /></label>
        <label className="field">{t("Clock out")}<input type="time" value={outTime} onChange={(e) => setOut(e.target.value)} /></label>
      </div>
      {next && <p className={minutes > 16 * 60 ? "error" : "muted"}>{t("Hours")}: {hoursText(minutes)}</p>}
      {clash && <p className="error">{t("These hours overlap with other hours on {date}.", { date: new Date(clash.inAt).toLocaleDateString(locale()) })}</p>}
      {outside && <p className="error">{t("Pick a day in this pay period.")}</p>}
      <div className="row end">
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn primary" disabled={!next || !!clash || outside} onClick={() => { dispatch({ type: "saveShift", shift: next! }); onClose(); }}>{t("Save")}</button>
      </div>
    </Modal>
  );
}

function PayForm({ row, period, current, onClose }: { row: PayrollRow; period: Period; current: boolean; onClose: () => void }) {
  const { dispatch } = useStore();
  const [amount, setAmount] = useState(centsToInput(row.owedCents));
  const [method, setMethod] = useState<PayrollPayment["method"]>("check");
  const [note, setNote] = useState("");
  const cents = parseMoney(amount);
  const tooMuch = cents !== null && cents > row.owedCents;
  const save = () => {
    dispatch({
      type: "payStaff",
      alreadyPaidCents: row.paidCents,
      payment: {
        id: newId("P"), staffId: row.staffId, periodStart: period.start, paidAt: nowIso(),
        amountCents: cents!, method, note: note.trim(), rates: row.rates,
      },
    });
    onClose();
  };
  return (
    <Modal title={t("Pay {name}", { name: row.name })} onClose={onClose}>
      <p className="muted">{periodText(period)}</p>
      {current && <p className="muted small">{t("This period is still running. Anything earned after this payment will show as still owed.")}</p>}
      <div className="seg big">
        {(Object.keys(METHOD_LABEL) as PayrollPayment["method"][]).map((m) => (
          <button key={m} className={method === m ? "on" : ""} aria-pressed={method === m} onClick={() => setMethod(m)}>{t(METHOD_LABEL[m])}</button>
        ))}
      </div>
      <div className="form-grid">
        <label className="field">{t("Amount")}<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="field">{t("Note (check number…)")}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <p className={tooMuch ? "error" : "muted small"}>
        {tooMuch
          ? t("That is more than the {amount} still owed.", { amount: fmt(row.owedCents) })
          : t("Paying part cash, part check? Record one, then press Mark paid again for the rest.")}
      </p>
      <div className="row end">
        <button className="btn" onClick={onClose}>{t("Cancel")}</button>
        <button className="btn primary" disabled={!cents || tooMuch} onClick={save}>{t("Mark paid")}</button>
      </div>
    </Modal>
  );
}

function PaySlip({ row, period, onClose }: { row: PayrollRow; period: Period; onClose: () => void }) {
  const { state } = useStore();
  const doc = paySlipDoc(row, period, state, lang());
  const { print, printing, printMsg } = usePrinter(() => doc);
  return (
    <Modal title={t("Pay slip")} onClose={onClose}>
      <PrintPreview doc={doc} paperWidthMm={state.settings.printer.paperWidthMm} />
      {printMsg && <p className={printMsg.ok ? "ok" : "error"}>{printMsg.text}</p>}
      <div className="row end">
        <button className="btn" onClick={onClose}>{t("Close")}</button>
        {printMsg && !printMsg.ok && <button className="btn" onClick={() => window.print()}>{t("Print dialog")}</button>}
        <button className="btn primary" disabled={printing} onClick={() => void print()}>🖨 {t("Print pay slip")}</button>
      </div>
    </Modal>
  );
}

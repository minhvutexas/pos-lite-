import { useMemo, useState } from "react";
import { fmt, formatPhone, normalizePhone, parseMoney, centsToInput } from "../domain/money";
import { subtotal } from "../domain/ticket";
import { turnOrder } from "../domain/turns";
import type { Ticket } from "../domain/types";
import { newId, nowIso, useStore } from "../state/store";
import { elapsed, Modal, StaffChip, useNow } from "../ui/common";
import { Checkout } from "./Checkout";
import { Receipt } from "./Receipt";

export function Register() {
  const { state, dispatch } = useStore();
  const now = useNow();
  const open = state.tickets.filter((t) => t.status === "open");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [checkoutId, setCheckoutId] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);

  const selected = open.find((t) => t.id === selectedId) ?? null;
  const order = turnOrder(state.turns);
  const busy = new Set(open.flatMap((t) => t.lines.map((l) => l.staffId)).filter(Boolean));
  const activeStaff = staffId ?? order.find((e) => !busy.has(e.staffId))?.staffId ?? order[0]?.staffId ?? null;

  const newTicket = () => {
    const id = newId("T");
    dispatch({ type: "newTicket", at: nowIso(), ticketId: id });
    setSelectedId(id);
  };

  return (
    <div className="register">
      <section className="panel tickets-panel">
        <div className="panel-head">
          <h2>Tickets <span className="badge">{open.length}</span></h2>
          <button className="btn primary" onClick={newTicket}>+ New</button>
        </div>
        {open.length === 0 && <p className="empty">No open tickets. Tap <b>+ New</b> or check a customer in.</p>}
        <div className="ticket-list">
          {open.map((t) => (
            <button key={t.id} className={`ticket-card ${t.id === selectedId ? "active" : ""}`} onClick={() => setSelectedId(t.id)}>
              <div className="row between">
                <b>#{t.number} {t.customerName}</b>
                <span className="muted small">{elapsed(t.createdAt, now)}</span>
              </div>
              <div className="chips">
                {t.lines.length === 0 ? <span className="muted small">No services</span> :
                  [...new Set(t.lines.map((l) => l.staffId))].map((s) => <StaffChip key={s ?? "none"} staffId={s} />)}
              </div>
              <div className="row between small">
                <span className={`status ${t.lines.some((l) => l.staffId) ? "in-service" : "waiting"}`}>
                  {t.lines.some((l) => l.staffId) ? "In service" : "Waiting"}
                </span>
                <b>{fmt(subtotal(t.lines))}</b>
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="panel editor-panel">
        {selected ? (
          <TicketEditor
            ticket={selected}
            activeStaffId={activeStaff}
            onCheckout={() => setCheckoutId(selected.id)}
            onDeleted={() => setSelectedId(null)}
          />
        ) : (
          <div className="empty big">
            <p>Select a ticket on the left, or start a new one.</p>
            <button className="btn primary lg" onClick={newTicket}>+ New ticket</button>
          </div>
        )}
      </section>

      <TurnPanel
        selectedStaffId={activeStaff}
        onSelect={(id) => setStaffId(id === staffId ? null : id)}
        busy={busy as Set<string>}
      />

      {checkoutId && (
        <Checkout
          ticketId={checkoutId}
          onClose={() => setCheckoutId(null)}
          onPaid={() => {
            setReceiptId(checkoutId);
            setCheckoutId(null);
            setSelectedId(null);
          }}
        />
      )}
      {receiptId && <Receipt ticketId={receiptId} onClose={() => setReceiptId(null)} justPaid />}
    </div>
  );
}

function TicketEditor({ ticket, activeStaffId, onCheckout, onDeleted }: {
  ticket: Ticket; activeStaffId: string | null; onCheckout: () => void; onDeleted: () => void;
}) {
  const { state, dispatch } = useStore();
  const services = state.services.filter((s) => !s.archived);
  const categories = useMemo(() => [...new Set(services.map((s) => s.category))], [services]);
  const [category, setCategory] = useState(categories[0] ?? "");
  const [editingPrice, setEditingPrice] = useState<string | null>(null);
  const [priceText, setPriceText] = useState("");
  const [pickCustomer, setPickCustomer] = useState(false);
  const activeStaff = state.staff.filter((s) => s.active);

  const savePrice = (lineId: string) => {
    const cents = parseMoney(priceText);
    if (cents !== null) dispatch({ type: "updateLine", ticketId: ticket.id, lineId, priceCents: cents });
    setEditingPrice(null);
  };

  return (
    <div className="editor">
      <div className="panel-head">
        <div>
          <h2>Ticket #{ticket.number}</h2>
          <button className="link" onClick={() => setPickCustomer(true)}>
            👤 {ticket.customerName}{" "}
            {ticket.customerId && <span className="muted small">· {state.customers.find((c) => c.id === ticket.customerId)?.points ?? 0} pts</span>}
          </button>
        </div>
        <div className="row">
          <span className="muted small">Adding for:</span> <StaffChip staffId={activeStaffId} />
        </div>
      </div>

      <div className="tabs">
        {categories.map((c) => (
          <button key={c} className={`tab ${c === category ? "active" : ""}`} onClick={() => setCategory(c)}>{c}</button>
        ))}
      </div>
      {services.length === 0 && (
        <p className="empty">No services yet. <a href="#/settings/services">Add your services in Settings</a> to put them on tickets.</p>
      )}
      <div className="service-grid">
        {services.filter((s) => s.category === category).map((s) => (
          <button
            key={s.id}
            className="btn service"
            onClick={() => dispatch({ type: "addLine", ticketId: ticket.id, lineId: newId("L"), serviceId: s.id, staffId: activeStaffId })}
          >
            <span>{s.name}</span>
            <b>{fmt(s.priceCents)}</b>
          </button>
        ))}
      </div>

      <table className="lines">
        <thead>
          <tr><th>Service</th><th>Technician</th><th className="num">Price</th><th /></tr>
        </thead>
        <tbody>
          {ticket.lines.length === 0 && (
            <tr><td colSpan={4} className="empty">Tap a service above to add it.</td></tr>
          )}
          {ticket.lines.map((l) => (
            <tr key={l.id}>
              <td>{l.name}</td>
              <td>
                <select
                  value={l.staffId ?? ""}
                  onChange={(e) => dispatch({ type: "updateLine", ticketId: ticket.id, lineId: l.id, staffId: e.target.value || null })}
                  className={l.staffId ? "" : "warn"}
                >
                  <option value="">— Assign —</option>
                  {activeStaff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </td>
              <td className="num">
                {editingPrice === l.id ? (
                  <input
                    className="price-input"
                    autoFocus
                    inputMode="decimal"
                    value={priceText}
                    onChange={(e) => setPriceText(e.target.value)}
                    onBlur={() => savePrice(l.id)}
                    onKeyDown={(e) => e.key === "Enter" && savePrice(l.id)}
                  />
                ) : (
                  <button className="link" onClick={() => { setEditingPrice(l.id); setPriceText(centsToInput(l.priceCents)); }}>
                    {fmt(l.priceCents)}
                  </button>
                )}
              </td>
              <td className="num">
                <button className="btn ghost sm" onClick={() => dispatch({ type: "removeLine", ticketId: ticket.id, lineId: l.id })} aria-label="Remove">✕</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="editor-foot">
        <button
          className="btn danger-outline"
          onClick={() => {
            dispatch({ type: "deleteTicket", ticketId: ticket.id });
            onDeleted();
          }}
        >
          Delete ticket
        </button>
        <div className="total-line">Subtotal <b>{fmt(subtotal(ticket.lines))}</b></div>
        <button className="btn primary lg" disabled={ticket.lines.length === 0} onClick={onCheckout}>Checkout →</button>
      </div>

      {pickCustomer && <CustomerPicker ticket={ticket} onClose={() => setPickCustomer(false)} />}
    </div>
  );
}

function CustomerPicker({ ticket, onClose }: { ticket: Ticket; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const digits = normalizePhone(q);
  const matches = q.trim()
    ? state.customers.filter((c) =>
        c.name.toLowerCase().includes(q.toLowerCase()) || (digits.length >= 3 && normalizePhone(c.phone).includes(digits)),
      ).slice(0, 8)
    : state.customers.slice(-8).reverse();

  const choose = (id: string | null, displayName: string) => {
    dispatch({ type: "setTicketCustomer", ticketId: ticket.id, customerId: id, customerName: displayName });
    onClose();
  };

  return (
    <Modal title="Customer" onClose={onClose}>
      <input className="search" autoFocus placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pick-list">
        <button className="pick" onClick={() => choose(null, "Walk-in")}>Walk-in (no customer)</button>
        {matches.map((c) => (
          <button key={c.id} className="pick" onClick={() => choose(c.id, c.name)}>
            <b>{c.name}</b> <span className="muted">{formatPhone(c.phone)} · {c.points} pts · {c.visits} visits</span>
          </button>
        ))}
      </div>
      {digits.length === 10 && !state.customers.some((c) => normalizePhone(c.phone) === digits) && (
        <div className="new-customer">
          <h3>New customer {formatPhone(digits)}</h3>
          <div className="row">
            <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <button
              className="btn primary"
              disabled={!name.trim()}
              onClick={() => {
                const id = newId("C");
                dispatch({
                  type: "upsertCustomer",
                  customer: { id, name: name.trim(), phone: digits, points: 0, visits: 0, totalSpentCents: 0, createdAt: nowIso() },
                });
                choose(id, name.trim());
              }}
            >
              Add & select
            </button>
          </div>
        </div>
      )}
      {digits.length > 0 && digits.length < 10 && <p className="muted small">Type the full 10-digit phone to add a new customer.</p>}
    </Modal>
  );
}

function TurnPanel({ selectedStaffId, onSelect, busy }: { selectedStaffId: string | null; onSelect: (id: string) => void; busy: Set<string> }) {
  const { state, dispatch } = useStore();
  const order = turnOrder(state.turns);
  const off = state.staff.filter((s) => s.active && !state.turns.some((e) => e.staffId === s.id));
  return (
    <section className="panel turn-panel">
      <div className="panel-head"><h2>Turn list</h2></div>
      {state.staff.every((s) => !s.active) ? (
        <p className="empty">No technicians yet. <a href="#/settings/staff">Add your technicians in Settings</a>, then clock them in here.</p>
      ) : order.length === 0 && <p className="empty">Nobody clocked in. Tap a name below.</p>}
      <ol className="turns">
        {order.map((e, i) => {
          const s = state.staff.find((x) => x.id === e.staffId);
          if (!s) return null;
          return (
            <li key={e.staffId} className={`turn ${selectedStaffId === s.id ? "active" : ""}`}>
              <button className="turn-main" onClick={() => onSelect(s.id)}>
                <span className="turn-pos">{i + 1}</span>
                <span className="dot" style={{ background: s.color }} />
                <span className="turn-name">{s.name}</span>
                {busy.has(s.id) && <span className="busy">busy</span>}
                <span className="turn-count">{e.turns}</span>
              </button>
              <div className="turn-actions">
                <button className="btn ghost sm" onClick={() => dispatch({ type: "adjustTurn", staffId: s.id, delta: -0.5 })} aria-label="Minus half turn">−½</button>
                <button className="btn ghost sm" onClick={() => dispatch({ type: "adjustTurn", staffId: s.id, delta: 0.5 })} aria-label="Plus half turn">+½</button>
                <button className="btn ghost sm" onClick={() => dispatch({ type: "clockOut", staffId: s.id })}>Out</button>
              </div>
            </li>
          );
        })}
      </ol>
      {off.length > 0 && (
        <>
          <h3 className="muted small">Clock in</h3>
          <div className="chips">
            {off.map((s) => (
              <button key={s.id} className="chip btn-chip" style={{ borderColor: s.color }} onClick={() => dispatch({ type: "clockIn", at: nowIso(), staffId: s.id })}>
                + {s.name}
              </button>
            ))}
          </div>
        </>
      )}
      <p className="muted small hint">Tap a technician to add services for them. Next free tech is chosen automatically.</p>
    </section>
  );
}
